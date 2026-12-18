/**
 * Reglas del cron de sincronización, separadas del endpoint para poder
 * probarlas sin arrancar Next.
 *
 * - Autenticación por `CRON_SECRET` en tiempo constante.
 * - Solo producción (`VERCEL_ENV=production`), salvo `MARKETING_CRON_ALLOW_LOCAL=true`.
 * - Sin comprobación de hora local: el plan Hobby solo admite **una** ejecución
 *   diaria y Vercel programa siempre en UTC, así que `15 4 * * *` cae a las
 *   05:15 en horario de invierno y a las 06:15 en verano. Exigir la hora local
 *   exacta haría que la mitad del año no se ejecutara nada, y un reintento o un
 *   arranque con retraso quedaría descartado. La idempotencia la garantizan el
 *   `run_id` por (dataset, cuenta, día) y `mkt_publish`.
 */

import { createHash, timingSafeEqual } from 'node:crypto'

import { runIncremental, type BackfillSummary } from './backfill'
import type { Logger } from './logger'
import type { Runtime } from './runtime'

/** Días cerrados que se releen en cada ejecución. */
export const GA4_DAYS = 3
export const ADS_DAYS = 7

export type CronDecision =
  | { ok: true; skipped: false }
  | { ok: false; status: number; error: string }

export type CronGateOptions = {
  secret?: string | null
  providedSecret?: string | null
  vercelEnv?: string | null
  allowOverride?: boolean
}

/** Comparación en tiempo constante; nunca revela longitud ni contenido. */
export function secretMatches(provided: string | null | undefined, expected: string): boolean {
  if (!provided) return false
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

/** Secreto de la petición: `Authorization: Bearer *** (Vercel) o `x-cron-secret`. */
export function readProvidedSecret(headers: Headers): string | null {
  const authorization = headers.get('authorization')
  if (authorization?.toLowerCase().startsWith('bearer ')) return authorization.slice(7).trim()
  return headers.get('x-cron-secret')
}

export function evaluateCronGate(options: CronGateOptions): CronDecision {
  const secret = options.secret ?? null
  if (!secret) return { ok: false, status: 500, error: 'CRON_SECRET no configurado' }
  if (!secretMatches(options.providedSecret, secret)) return { ok: false, status: 401, error: 'no autorizado' }

  const allowOverride = options.allowOverride ?? false
  if (!allowOverride && (options.vercelEnv ?? null) !== 'production') {
    return { ok: false, status: 403, error: 'solo se ejecuta en producción' }
  }

  return { ok: true, skipped: false }
}

export type CronSyncOptions = {
  runtime: Runtime
  logger?: Logger
  now?: Date
  ga4Days?: number
  adsDays?: number
  /** Límite de peticiones simultáneas a las APIs. */
  concurrency?: number
}

/** Ejecuta la ventana diaria (3 días de GA4, 7 de Ads) y devuelve el resumen. */
export async function runCronSync(options: CronSyncOptions): Promise<BackfillSummary[]> {
  return runIncremental({
    runtime: options.runtime,
    logger: options.logger,
    now: options.now,
    ga4Days: options.ga4Days ?? GA4_DAYS,
    adsDays: options.adsDays ?? ADS_DAYS,
    concurrency: options.concurrency,
  })
}
