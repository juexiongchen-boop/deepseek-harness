import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { runLoaderSmoke, LOADER_SMOKE_TEST_TIMEOUT_MS } from '@deepseek-ai/dsh-loader-smoke'

it('keeps explicit and legacy display media across restore without leaking into either text-only session', async () => {
  const driver = fileURLToPath(new URL('./fixtures/media-display-driver.ts', import.meta.url))
  const result = await runLoaderSmoke({
    label: 'media-display', tempDirPrefix: 'dsh-media-display-', binScript: driver, libBinScript: driver,
    configPath: fileURLToPath(new URL('../media-display.cordis.snapshot.yml', import.meta.url)),
    tsconfigPath: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)),
  })
  const output = result.stdout.trim().split('\n').findLast(line => line.startsWith('{'))!
  expect(JSON.parse(output)).toMatchInlineSnapshot(`
    {
      "displayed": [
        {
          "name": "legacy.png",
          "type": "image",
        },
        {
          "name": "shown.png",
          "type": "image",
        },
        {
          "name": "shown.mp4",
          "type": "video",
        },
      ],
      "modelMedia": [],
      "otherSessionMedia": [],
      "requestCount": 5,
      "restored": true,
    }
  `)
}, LOADER_SMOKE_TEST_TIMEOUT_MS)

it.each(['standard', 'code', 'cordis'])('%s has no shared-directory media scanner', async (preset) => {
  const config = await readFile(new URL(`../../../apps/cli/config/agent-presets/${preset}/agent.cordis.yml`, import.meta.url), 'utf8')
  expect(config).not.toContain('media-autodisplay')
})
