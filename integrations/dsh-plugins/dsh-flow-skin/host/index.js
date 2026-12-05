/**
 * dsh-flow-skin host plugin.
 *
 * The skin lives almost entirely in the browser half (client/client.js):
 * token overrides through the theme service plus one injected stylesheet
 * and decorative DOM layers. This host entry only serves the vendored
 * three.js UMD build that the client's single shared WebGL renderer
 * depends on (`/flow-skin/vendor/three.min.js`, whitelisted file names,
 * read straight from the plugin's vendor/ directory — same pattern as
 * knowledge-graph's vendor route).
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-flow-skin'
export const inject = ['webServer']

/** 客户端通过 /flow-skin/vendor/<name> 拉取的 UMD vendor 文件白名单。 */
const VENDOR_FILES = new Set(['three.min.js'])
const VENDOR_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor')

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/flow-skin',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const vendorMatch = /^\/flow-skin\/vendor\/([\w.-]+)$/.exec(url.pathname)
      if (vendorMatch !== null && VENDOR_FILES.has(vendorMatch[1]) && (req.method === 'GET' || req.method === 'HEAD')) {
        try {
          const body = await readFile(join(VENDOR_DIR, vendorMatch[1]))
          res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' })
          res.end(body)
        } catch {
          res.writeHead(404)
          res.end()
        }
        return
      }
      res.writeHead(404)
      res.end()
    },
  }), 'flow-skin: vendor route')
}
