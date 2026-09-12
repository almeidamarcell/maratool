# maratool-crx-api

Proxies packed-extension downloads for `/crx-viewer`. Extension stores send no
CORS headers, so a browser cannot fetch a `.crx` itself.

## Deploy

    cd worker-crx
    npm install
    npx wrangler deploy

The page calls `https://maratool-crx-api.maravilhosa.workers.dev`. If the
worker is not deployed the page still works: the file dropzone never touches
this service, and the URL field reports that store loading is unavailable.

## Not an open proxy

Only the extension stores and GitHub release assets are reachable. Requests
are HTTPS-only, capped at 48 MB while streaming, checked for a `Cr24` or `PK`
magic number, and rate limited per IP. Anyone who needs to inspect an archive
from somewhere else downloads it and drops it into the page, which is the mode
that touches no server at all.

## Maintenance

`PRODVERSION` in `src/index.js` is the Chrome version the update endpoint is
told to expect. If Google starts refusing it, bump it here. That is a worker
deploy, not a site rebuild.
