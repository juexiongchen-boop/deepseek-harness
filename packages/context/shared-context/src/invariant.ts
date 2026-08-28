/** Package-owned shared-context invariant companion. @module @deepseek-ai/dsh-shared-context/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-shared-context'

/** Cordis companion plugin name. */
export const name = 'shared-context-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * Shared-context writes no durable session events of its own: the runtime
 * snapshot it contributes is rendered and attributed by
 * `@deepseek-ai/dsh-system-prompt`. There is therefore nothing to validate
 * durably; the companion only reserves the package name.
 */
const install: InvariantInstaller = () => {}

/**
 * Register the shared-context invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
