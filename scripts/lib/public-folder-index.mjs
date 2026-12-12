// The HP calculator app is a prebuilt static site under public/hp-calculators/,
// one folder per page. Cloudflare Pages and `astro preview` serve a folder's
// index.html at its trailing-slash URL; `astro dev` does not, so the framed
// calculator would 404 locally without this. Dev server only.
export function publicFolderIndex(prefix) {
  return {
    name: 'public-folder-index',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url?.startsWith(prefix)) {
          req.url = req.url.replace(/^([^?]*\/)(\?.*)?$/, (_, path, query = '') => `${path}index.html${query}`)
        }
        next()
      })
    },
  }
}
