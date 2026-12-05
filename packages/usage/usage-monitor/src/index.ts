/**
 * Host-side DeepSeek account-balance query over the Typert Remote boundary.
 * @module @deepseek-ai/dsh-usage-monitor
 */

import { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type {
  UsageMonitorBalanceRequest,
  UsageMonitorBalanceResult,
  UsageMonitorBalanceValue,
} from './types.ts'

export type * from './types.ts'

/** DeepSeek balance endpoint base URL used when a request omits one. */
const DEFAULT_BASE_URL = 'https://api.deepseek.com'

/** Credential reference for the DeepSeek API key. */
const DEEPSEEK_KEY_REF = 'DEEPSEEK_API_KEY'

declare module '@deepseek-ai/cordis' {
  interface Context {
    usageMonitor: UsageMonitorService
  }
}

/** Wire shape of the upstream `/user/balance` response. */
interface BalanceResponse {
  is_available?: boolean
  balance_infos?: Array<{
    currency?: string
    total_balance?: string
    granted_balance?: string
    topped_up_balance?: string
  }>
}

/** Host service exposing the `usageMonitor` Remote namespace. */
export class UsageMonitorService extends TypertRemoteService {
  static inject = ['credentials']

  constructor(ctx: Context) {
    super(ctx, 'usageMonitor')
  }

  /**
   * Query the DeepSeek account balance for the configured API key.
   * @param request - optional base URL override.
   * @returns the upstream balance projection or an explicit failure.
   */
  @Remote('balance')
  async balance(request: UsageMonitorBalanceRequest): Promise<UsageMonitorBalanceResult> {
    const cred = await this.ctx.credentials.resolve(credentialRef(DEEPSEEK_KEY_REF))
    const envKey = process.env[DEEPSEEK_KEY_REF]
    const key = cred?.value ?? (envKey !== undefined && envKey !== '' ? envKey : undefined)
    if (key === undefined) {
      return {
        ok: false,
        error: {
          code: 'unconfigured',
          message: 'DeepSeek API key is not configured (DEEPSEEK_API_KEY)',
        },
      }
    }
    const base = request.baseURL ?? DEFAULT_BASE_URL
    const url = base.replace(/\/+$/, '') + '/user/balance'
    try {
      const res = await fetch(url, { headers: { authorization: `Bearer ${key}` } })
      if (!res.ok) {
        return {
          ok: false,
          error: { code: 'upstream', message: `balance request failed: HTTP ${res.status}` },
        }
      }
      const json = await res.json() as BalanceResponse
      const info = json.balance_infos?.[0]
      const value: UsageMonitorBalanceValue = {
        isAvailable: json.is_available !== false,
        ...(info?.currency === undefined ? {} : { currency: info.currency }),
        ...(info?.total_balance === undefined ? {} : { totalBalance: info.total_balance }),
        ...(info?.granted_balance === undefined ? {} : { grantedBalance: info.granted_balance }),
        ...(info?.topped_up_balance === undefined ? {} : { toppedUpBalance: info.topped_up_balance }),
      }
      return { ok: true, value }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        error: { code: 'upstream', message: `balance request failed: ${message}` },
      }
    }
  }
}

export default UsageMonitorService
