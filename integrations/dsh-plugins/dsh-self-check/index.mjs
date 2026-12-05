/** Human diagnostics over the same runner used before boot; no model request is made. */
import { fileURLToPath } from 'node:url'
import { readConfig, runChecks } from './checks.mjs'

export const name = 'local-self-check'
export const inject = ['commands']

/**
 * Register /doctor with reversible ownership. Runtime checks never boot another server.
 * @param {object} ctx Cordis context carrying commands.
 */
export function apply(ctx) {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const configPath = fileURLToPath(new URL('./self-check.config.json', import.meta.url))
  ctx.effect(() => ctx.commands.register({
    name: 'doctor',
    description: 'Check local startup prerequisites; run pnpm run doctor for build and fresh-boot verification.',
    handler: async ({ signal, rawInput }) => {
      if (rawInput.trim()) return { kind: 'error', text: '/doctor does not accept arguments.' }
      try {
        const report = await runChecks({ root, config: readConfig(configPath), signal, mode: 'quick' })
        return {
          kind: report.ok ? 'success' : 'error',
          text: report.results.map(row => `[${row.status}] ${row.id}: ${row.message}`).join('\n') + '\nQuick check only; fresh boot and build were not tested.',
        }
      } catch {
        return { kind: 'error', text: 'Self-check could not complete. Run pnpm run doctor in the source checkout.' }
      }
    },
  }), 'self-check: command')
}
