/**
 * Reintentos con backoff exponencial + jitter.
 *
 * Se usa para las llamadas a Google (429 / 5xx / fallos de red). El `sleep` y
 * el generador aleatorio se inyectan para que los tests no esperen de verdad.
 */

import { isMarketingError } from './errors'

export type RetryOptions = {
  attempts?: number
  baseDelayMs?: number
  maxDelayMs?: number
  jitterRatio?: number
  rng?: () => number
  sleep?: (ms: number) => Promise<void>
  isRetryable?: (error: unknown) => boolean
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 429 y 5xx son reintentables; el resto de 4xx no. */
export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

export function defaultIsRetryable(error: unknown): boolean {
  if (isMarketingError(error)) {
    if (error.retryable) return true
    if (error.code === 'API_ERROR') {
      const status = Number(error.details.status ?? 0)
      return status === 0 || isRetryableHttpStatus(status)
    }
    return false
  }
  if (error instanceof Error) {
    // Fallos de red y timeouts de fetch.
    return /fetch failed|network|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|timeout/i.test(
      error.message,
    )
  }
  return false
}

export function backoffDelay(
  attempt: number,
  { baseDelayMs = 500, maxDelayMs = 30_000, jitterRatio = 0.25, rng = Math.random }: RetryOptions = {},
): number {
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt)
  const jitter = exponential * jitterRatio * (rng() * 2 - 1)
  return Math.max(0, Math.round(exponential + jitter))
}

export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = options.attempts ?? 4
  const sleep = options.sleep ?? defaultSleep
  const isRetryable = options.isRetryable ?? defaultIsRetryable
  let lastError: unknown

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation(attempt)
    } catch (error) {
      lastError = error
      const isLast = attempt === attempts - 1
      if (isLast || !isRetryable(error)) throw error
      const delayMs = backoffDelay(attempt, options)
      options.onRetry?.({ attempt, delayMs, error })
      await sleep(delayMs)
    }
  }

  throw lastError
}
