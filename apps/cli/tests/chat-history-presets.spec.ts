import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { describe, expect, it } from 'vitest'

const CLI_ROOT = fileURLToPath(new URL('../', import.meta.url))
const HISTORY_PRESETS = ['standard', 'code', 'cordis'] as const
const HISTORY_TOOL = '@deepseek-ai/dsh-tool-session-query'

describe('chat history preset composition', () => {
  it('ships the model-facing query package with the CLI', async () => {
    const manifest = JSON.parse(await readFile(join(CLI_ROOT, 'package.json'), 'utf8'))
    expect(manifest.dependencies[HISTORY_TOOL]).toBe('workspace:^')
  })

  it.each(HISTORY_PRESETS)('%s mounts workspace-authorized history tools', (preset) => {
    const path = join(CLI_ROOT, 'config', 'agent-presets', preset, 'agent.cordis.yml')
    const entries = loadOverlayPatches('chat history preset test', path)
    expect(entries).toContainEqual({ id: 'tool-session-query', name: HISTORY_TOOL })
  })
})
