import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

process.env.COWART_WIDGET_BUILD = '1'

const root = fileURLToPath(new URL('.', import.meta.url))
const { build } = await import('vite')

await build({
  root,
  base: '/canvas/',
  build: { outDir: 'dist', emptyOutDir: true },
})

const dist = join(root, 'dist')
await copyFile(join(root, '..', 'static', 'dsh-bridge.js'), join(dist, 'dsh-bridge.js'))

const indexPath = join(dist, 'index.html')
let html = await readFile(indexPath, 'utf8')
const bridgeTag = '<script src="/canvas/dsh-bridge.js"></script>'
if (!html.includes(bridgeTag)) {
  const marker = '<script type="module"'
  const at = html.indexOf(marker)
  if (at === -1) throw new Error('build: could not find module script tag in dist/index.html')
  html = `${html.slice(0, at)}${bridgeTag}${html.slice(at)}`
  await writeFile(indexPath, html)
}
console.log(`dsh-canvas app built into ${dist}`)
