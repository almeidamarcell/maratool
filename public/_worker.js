import {
  applyEmbedFrameHeaders,
  isEmbedRequest,
} from "./embed-frame-headers.js";

// Cloudflare Pages worker. It redirects legacy exercise URLs, adds the
// frame-ancestors rewrite for ?embed=1, and serves everything else as a
// static asset. That fall-through is what fixes the 500 on /compare/* where a
// leftover worker from a previous deploy was intercepting these paths.
//
// It has no API routes and no bindings besides ASSETS. The extension's price,
// founders seat count, checkout and Stripe webhook all live in the licensing
// service at license.maratool.com; this site only links to it.

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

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
