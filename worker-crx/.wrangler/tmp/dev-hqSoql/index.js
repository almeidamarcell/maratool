var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var MAX_BYTES = 48 * 1024 * 1024;
var RATE_LIMIT_WINDOW = 6e4;
var RATE_LIMIT_MAX = 20;
var PRODVERSION = "131.0.0.0";
var EXTENSION_ID = /^[a-p]{32}$/;
var ALLOWED_HOSTS = /* @__PURE__ */ new Set([
  "clients2.google.com",
  "clients2.googleusercontent.com",
  "edge.microsoft.com",
  "addons.mozilla.org",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com"
]);
var ALLOWED_SUFFIXES = [".gvt1.com", ".googleusercontent.com", ".deploy.static.microsoft"];
var rateLimitMap = /* @__PURE__ */ new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now - entry.start > RATE_LIMIT_WINDOW) {
    rateLimitMap.set(ip, { start: now, count: 1 });
    return false;
  }
  entry.count++;
  return entry.count > RATE_LIMIT_MAX;
}
__name(isRateLimited, "isRateLimited");
function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "https://maratool.com",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };
}
__name(corsHeaders, "corsHeaders");
function errorResponse(message, status, env) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(env) }
  });
}
__name(errorResponse, "errorResponse");
function hostAllowed(url) {
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (ALLOWED_HOSTS.has(host)) return true;
  if (host === "github.com") return /^\/[^/]+\/[^/]+\/releases\/download\//.test(url.pathname);
  return ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
__name(hostAllowed, "hostAllowed");
function storeUrl(store, id) {
  const x = `id%3D${id}%26installsource%3Dondemand%26uc`;
  if (store === "edge") {
    return `https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&x=${x}`;
  }
  return `https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx2,crx3&prodversion=${PRODVERSION}&x=${x}`;
}
__name(storeUrl, "storeUrl");
function looksLikeArchive(prefix) {
  if (prefix.length < 2) return false;
  if (prefix[0] === 80 && prefix[1] === 75) return true;
  return prefix.length >= 4 && prefix[0] === 67 && prefix[1] === 114 && prefix[2] === 50 && prefix[3] === 52;
}
__name(looksLikeArchive, "looksLikeArchive");
function guardBody(body) {
  let total = 0;
  let prefix = new Uint8Array(0);
  let verified = false;
  return body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > MAX_BYTES) {
          controller.error(new Error("too-large"));
          return;
        }
        if (!verified) {
          const merged = new Uint8Array(prefix.length + chunk.byteLength);
          merged.set(prefix, 0);
          merged.set(chunk, prefix.length);
          prefix = merged;
          if (prefix.length < 4) return;
          verified = true;
          if (!looksLikeArchive(prefix)) {
            controller.error(new Error("not-archive"));
            return;
          }
          controller.enqueue(prefix);
          return;
        }
        controller.enqueue(chunk);
      },
      flush(controller) {
        if (!verified && prefix.length) {
          if (!looksLikeArchive(prefix)) {
            controller.error(new Error("not-archive"));
            return;
          }
          controller.enqueue(prefix);
        }
      }
    })
  );
}
__name(guardBody, "guardBody");
async function handleCrx(request, env, ctx) {
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const direct = params.get("url");
  let target;
  if (id) {
    if (!EXTENSION_ID.test(id)) return errorResponse("That is not a valid extension ID.", 400, env);
    const store = params.get("store") === "edge" ? "edge" : "chrome";
    target = storeUrl(store, id);
  } else if (direct) {
    let parsed;
    try {
      parsed = new URL(direct);
    } catch (e) {
      return errorResponse("That URL could not be read.", 400, env);
    }
    if (!hostAllowed(parsed)) {
      return errorResponse(
        "This proxy only fetches from the extension stores and GitHub release assets. Download the file and drop it into the page instead.",
        403,
        env
      );
    }
    target = parsed.href;
  } else {
    return errorResponse("Pass either an extension ID or a URL.", 400, env);
  }
  const cacheKey = new Request(target, { method: "GET" });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) {
    const headers2 = new Headers(cached.headers);
    for (const [k, v] of Object.entries(corsHeaders(env))) headers2.set(k, v);
    headers2.set("X-Proxy-Cache", "hit");
    return new Response(cached.body, { status: 200, headers: headers2 });
  }
  let upstream;
  try {
    upstream = await fetch(target, {
      redirect: "follow",
      headers: { "User-Agent": "maratool-crx-viewer" }
    });
  } catch (e) {
    return errorResponse("The store could not be reached. Try again, or download the file and drop it in.", 502, env);
  }
  if (upstream.status === 404) {
    return errorResponse("The store has no extension with that ID.", 404, env);
  }
  if (!upstream.ok) {
    return errorResponse(`The store answered with ${upstream.status}.`, 502, env);
  }
  if (!upstream.body || upstream.status === 204) {
    return errorResponse(
      "The store returned nothing for that ID. The extension is probably delisted or no longer available for download.",
      404,
      env
    );
  }
  const declared = Number(upstream.headers.get("Content-Length") || 0);
  if (declared > MAX_BYTES) {
    return errorResponse(
      "That extension is larger than this proxy will fetch. Download it and drop it into the page.",
      413,
      env
    );
  }
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Cache-Control": "public, max-age=86400",
    ...corsHeaders(env)
  });
  const [toClient, toCache] = guardBody(upstream.body).tee();
  ctx.waitUntil(cache.put(cacheKey, new Response(toCache, { headers: new Headers(headers) })));
  return new Response(toClient, { status: 200, headers });
}
__name(handleCrx, "handleCrx");
var src_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }
    if (url.pathname === "/health") {
      return new Response("ok", { headers: corsHeaders(env) });
    }
    if (url.pathname !== "/api/crx") {
      return errorResponse("Not found.", 404, env);
    }
    if (request.method !== "GET") {
      return errorResponse("Use GET.", 405, env);
    }
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (isRateLimited(ip)) {
      return errorResponse("Too many requests. Wait a minute, or drop the file in directly.", 429, env);
    }
    return handleCrx(request, env, ctx);
  }
};

// node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-Kp2Rei/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-Kp2Rei/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
