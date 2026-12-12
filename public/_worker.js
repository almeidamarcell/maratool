import {
  applyEmbedFrameHeaders,
  isEmbedRequest,
} from "./embed-frame-headers.js";
import { pricing } from "./extension-bands.js";
import {
  bandForCountry,
  sessionKey,
  shouldCountSession,
  SESSION_TTL_SECONDS,
} from "./extension-core.js";

// Cloudflare Pages worker. Everything that is not one of the three /api/*
// routes below is served as a static asset, which is what fixes the 500 on
// /compare/* where a leftover worker from a previous deploy was intercepting
// these paths.
//
// The three endpoints exist so the extension pricing block can be honest
// without an Astro adapter: the country has to come from the edge, and the
// launch counter has to come from real sales. astro.config.mjs stays
// adapter-free (see CLAUDE.md).
//
// Bindings, both optional. A missing one degrades the endpoint rather than
// breaking the site: the pricing block renders the launch price with no
// counter and no regional banner, which is the same fallback it uses when the
// fetch fails.
//   EXTENSION            KV namespace: the launch counter and webhook receipts
//   STRIPE_WEBHOOK_SECRET secret: whsec_… for signature verification

const CLAIMED_KEY = "launch:claimed";
/** Stripe rejects a timestamp this far from now; so do we, to stop replays. */
const SIGNATURE_TOLERANCE_SECONDS = 300;

function json(body, { status = 200, cache = "no-store" } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cache,
    },
  });
}

/**
 * The visitor's country and its pricing band.
 *
 * no-store is not a performance oversight. The Cloudflare edge cache is keyed
 * by URL, not by country, so a cached response here would hand one country's
 * band to every visitor after it — and the first one to arrive decides.
 */
function handleGeo(request) {
  const country = request.cf?.country ?? null;
  return json({ country, band: bandForCountry(country, pricing.bands) });
}

/**
 * How many launch copies are gone. Rendered only from this; the page never
 * carries a hardcoded or estimated number, and drops the counter entirely
 * when this fails.
 */
async function handleLaunchCount(env) {
  if (!env.EXTENSION) return json({ error: "counter unavailable" }, { status: 503 });
  const raw = await env.EXTENSION.get(CLAIMED_KEY);
  const claimed = Number(raw ?? "0");
  if (!Number.isSafeInteger(claimed) || claimed < 0) {
    return json({ error: "counter unavailable" }, { status: 503 });
  }
  return json(
    { claimed, cap: pricing.launch.cap },
    { cache: "public, max-age=60" },
  );
}

/** Timing-safe equality for two hex digests of equal expected length. */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Verify a Stripe-Signature header against the raw body.
 *
 * Without this the endpoint is an open counter: anyone who finds the URL can
 * POST it and move the number the pricing page prints.
 */
async function verifyStripeSignature(payload, header, secret) {
  if (!header || !secret) return false;

  const parts = Object.create(null);
  for (const piece of header.split(",")) {
    const [key, value] = piece.split("=", 2);
    if (!key || value === undefined) continue;
    // v1 can legitimately appear more than once during a secret rotation.
    (parts[key.trim()] ??= []).push(value.trim());
  }

  const timestamp = parts.t?.[0];
  const signatures = parts.v1 ?? [];
  if (!timestamp || signatures.length === 0) return false;

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > SIGNATURE_TOLERANCE_SECONDS) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`),
  );
  const expected = toHex(mac);
  return signatures.some((candidate) => safeEqual(expected, candidate));
}

/**
 * Count one completed checkout.
 *
 * Deduplicates sequential deliveries by session id, because Stripe retries a delivery it did not
 * get a 2xx for and keeps retrying for three days — without the receipt key
 * the counter would climb on retries alone.
 *
 * KV is eventually consistent and has no atomic increment: concurrent or
 * cross-region deliveries can undercount OR double-count. This is a preview
 * counter, not inventory enforcement. Checkout stays unconfigured until an
 * atomic receipt/counter and a server-enforced launch cap are in place.
 */
async function handleStripeWebhook(request, env) {
  if (!env.EXTENSION || !env.STRIPE_WEBHOOK_SECRET) {
    return json({ error: "webhook not configured" }, { status: 503 });
  }

  const payload = await request.text();
  const ok = await verifyStripeSignature(
    payload,
    request.headers.get("stripe-signature"),
    env.STRIPE_WEBHOOK_SECRET,
  );
  if (!ok) return json({ error: "bad signature" }, { status: 400 });

  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ error: "bad payload" }, { status: 400 });
  }

  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event?.type)) {
    // Acknowledge anything else, or Stripe retries it forever.
    return json({ ignored: event?.type ?? null });
  }

  const session = event?.data?.object;
  // Payment Links copy their metadata onto the Checkout Session. Count only
  // paid, live, one-time launch purchases of this product. Completing a
  // delayed-payment checkout is not yet a sale; its async success is.
  if (event.livemode !== true || session?.mode !== "payment" ||
      session?.payment_status !== "paid" ||
      session?.metadata?.maratool_offer !== "extension_launch") {
    return json({ ignored: "not a paid extension launch purchase" });
  }
  const id = session.id;
  const key = sessionKey(id);
  if (!key) return json({ error: "no session id" }, { status: 400 });

  const seen = await env.EXTENSION.get(key);
  if (!shouldCountSession(id, seen)) return json({ duplicate: true });

  const claimed = Number((await env.EXTENSION.get(CLAIMED_KEY)) ?? "0");
  if (!Number.isSafeInteger(claimed) || claimed < 0) {
    return json({ error: "counter unavailable" }, { status: 503 });
  }
  const next = claimed + 1;

  // Receipt first. If the second write fails Stripe retries, sees the receipt
  // and skips — the counter stays one short, which beats counting twice.
  await env.EXTENSION.put(key, "1", { expirationTtl: SESSION_TTL_SECONDS });
  await env.EXTENSION.put(CLAIMED_KEY, String(next));

  return json({ claimed: next, cap: pricing.launch.cap });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/geo") {
      return request.method === "GET"
        ? handleGeo(request)
        : json({ error: "method not allowed" }, { status: 405 });
    }
    if (url.pathname === "/api/launch-count") {
      return request.method === "GET"
        ? handleLaunchCount(env)
        : json({ error: "method not allowed" }, { status: 405 });
    }
    if (url.pathname === "/api/stripe-webhook") {
      return request.method === "POST"
        ? handleStripeWebhook(request, env)
        : json({ error: "method not allowed" }, { status: 405 });
    }

    // A Pages wildcard would redirect the search index, photos and SVGs too.
    // Exercise detail and hub routes consist entirely of slug segments.
    if (/^\/exercises\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\/?$/.test(url.pathname)) {
      url.pathname = "/web-tools" + url.pathname.replace(/\/?$/, "/");
      return Response.redirect(url.href, 301);
    }

    const response = await env.ASSETS.fetch(request);

    if (!isEmbedRequest(url)) {
      return response;
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: applyEmbedFrameHeaders(response.headers),
    });
  },
};
