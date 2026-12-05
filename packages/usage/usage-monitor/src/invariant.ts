/** Package-owned invariant companion. @module @deepseek-ai/dsh-usage-monitor/invariant */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-usage-monitor'

/** Cordis companion plugin name. */
export const name = 'usage-monitor-invariant'
/** Services required before the companion can reserve and check package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the service performs a stateless read-only upstream
 * query that owns no durable state, so no second authority exists to keep
 * consistent.
 */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['usageMonitor'] })

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
