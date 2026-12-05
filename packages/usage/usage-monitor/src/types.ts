/**
 * Public request, value, and failure vocabulary for DeepSeek account-balance
 * queries. This module contains types only so generated Remote clients can
 * consume it without importing Host runtime code.
 * @module @deepseek-ai/dsh-usage-monitor/types
 */

export interface UsageMonitorBalanceRequest {
  baseURL?: string
}

export interface UsageMonitorBalanceValue {
  isAvailable: boolean
  currency?: string
  totalBalance?: string
  grantedBalance?: string
  toppedUpBalance?: string
}

export interface UsageMonitorBalanceError {
  code: 'unconfigured' | 'upstream'
  message: string
}

export type UsageMonitorBalanceResult =
  | { ok: true; value: UsageMonitorBalanceValue }
  | { ok: false; error: UsageMonitorBalanceError }
