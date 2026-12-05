/** Package-owned review-host invariant companion. @module @deepseek-ai/dsh-review-host/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-review-host'

/** Cordis companion plugin name. */
export const name = 'review-host-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * Review-host writes no durable session events of its own; its outputs are
 * shared-context records and skill files. The companion only reserves the
 * package name.
 */
const install: InvariantInstaller = () => {}

/**
 * Register the review-host invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
