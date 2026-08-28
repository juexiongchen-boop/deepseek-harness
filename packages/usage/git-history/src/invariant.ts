/** Package-owned invariant companion. @module @deepseek-ai/dsh-git-history/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-git-history'

/** Cordis companion plugin name. */
export const name = 'git-history-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the service performs stateless read-only git queries
 * that own no durable state, so no second authority exists to keep consistent.
 */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['gitHistory'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
