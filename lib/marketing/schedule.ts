/**
 * Puerta de entrada del schedule de marketing.
 *
 * Tres decisiones, todas verificables sin arrancar Next:
 *
 * 1. **Entorno** (`evaluateScheduleGate`): el handler solo escribe en
 *    producción. Preview y los despliegues de rama se rechazan con 403 aunque
 *    tengan TODAS las variables de entorno cargadas — tener credenciales no es
 *    autorización.
 * 2. **Disparo** (`parseScheduleEvent`): la petición debe traer las cabeceras
 *    CloudEvent del programador de Vercel. Ese parseo valida forma, **no
 *    firma**, así que por sí solo no basta: la ruta de una función de Next sigue
 *    siendo alcanzable, y esas cabeceras se pueden escribir a mano. La puerta
 *    del punto 1 es la que impide que una petición forjada escriba en preview.
 * 3. **Resultado** (`scheduleOutcome`): si algún dataset falla, la ejecución no
 *    puede devolver 200. Devuelve 500 para que Vercel marque el fallo y avise;
 *    reintentar es seguro porque la importación es idempotente por `run_id`.
 */

import { parseScheduleEvent, ScheduleEventParseError } from '@vercel/schedules'

import type { BackfillSummary } from './backfill'
import type { EnvSource } from './env'
import type { Logger } from './logger'
import type { SyncStatus } from './sync'

/** Único entorno en el que una ejecución programada puede escribir. */
export const SCHEDULE_ENVIRONMENT = 'production'

export type ScheduleGateDenied = {
  allowed: false
  status: 403
  code: 'NOT_PRODUCTION'
  /** Valor observado de `VERCEL_ENV` (`null` si no está definido). */
  environment: string | null
  detail: string
}

export type ScheduleGateDecision = { allowed: true; environment: 'production' } | ScheduleGateDenied

/**
 * Solo producción. No hay lista de entornos «parecidos»: un valor ausente o
 * desconocido se rechaza, porque es justo lo que ocurre en un despliegue de
 * preview, en `next dev` y en una petición hecha a mano desde fuera.
 */
export function evaluateScheduleGate(env: EnvSource = process.env): ScheduleGateDecision {
  const raw = env.VERCEL_ENV
  const environment = raw == null || raw.trim() === '' ? null : raw.trim()
  if (environment === SCHEDULE_ENVIRONMENT) return { allowed: true, environment: 'production' }
  return {
    allowed: false,
    status: 403,
    code: 'NOT_PRODUCTION',
    environment,
    detail:
      environment === null
        ? 'VERCEL_ENV no está definido: solo una ejecución de producción puede escribir'
        : `VERCEL_ENV="${environment}": las escrituras programadas solo se permiten en producción`,
  }
}

export type ScheduleOutcomeStatus = 'ok' | 'partial' | 'failed'

export type ScheduleFailure = {
  source: string
  rows: number
  /** Reparto de estados de `mkt_runs` en esa tanda. */
  byStatus: Record<string, number>
}

export type ScheduleOutcome = {
  status: ScheduleOutcomeStatus
  httpStatus: 200 | 500
  detail: string
  failures: ScheduleFailure[]
}

type OutcomeSummary = Pick<BackfillSummary, 'source' | 'ok' | 'rows' | 'byStatus' | 'failures'>

const FAILED_STATUSES: readonly SyncStatus[] = ['error', 'partial', 'review-empty', 'stale']

/**
 * Traduce el resultado de la sincronización a lo que devolverá el schedule.
 *
 * - todos los datasets bien → `ok` / 200.
 * - todos mal → `failed` / 500.
 * - unos sí y otros no → `partial` / 500 (nunca 200: un fallo silencioso no se
 *   detecta hasta que alguien mira la base).
 *
 * El estado por dataset queda en `mkt_runs` (`success` / `partial` / `error`),
 * que es lo que sobrevive a la ejecución; este resumen es el de la respuesta.
 */
export function scheduleOutcome(summaries: readonly OutcomeSummary[]): ScheduleOutcome {
  if (summaries.length === 0) {
    return {
      status: 'failed',
      httpStatus: 500,
      detail: 'la ejecución no procesó ningún dataset',
      failures: [],
    }
  }

  const failed = summaries.filter((summary) => !summary.ok)
  const failures: ScheduleFailure[] = failed.map((summary) => ({
    source: summary.source,
    rows: summary.rows,
    byStatus: summary.byStatus,
  }))

  if (failed.length === 0) {
    return {
      status: 'ok',
      httpStatus: 200,
      detail: `sincronización correcta (${summaries.length} tanda(s))`,
      failures: [],
    }
  }

  const statuses = failed
    .flatMap((summary) => summary.failures.map((result) => result.status))
    .filter((status) => FAILED_STATUSES.includes(status))
  const detail =
    failed.length === summaries.length
      ? `fallaron todas las tandas (${summaries.length})`
      : `fallaron ${failed.length} de ${summaries.length} tandas`

  return {
    status: failed.length === summaries.length ? 'failed' : 'partial',
    httpStatus: 500,
    detail: statuses.length > 0 ? `${detail}: ${Array.from(new Set(statuses)).join(', ')}` : detail,
    failures,
  }
}

export type ScheduleExecutionContext = {
  logger: Logger
  now: Date
}

export type ScheduleRequestOptions = {
  env?: EnvSource
  logger?: Logger
  now?: () => Date
  /** Sustituye la ejecución real. Los tests comprueban que no se llama. */
  execute?: (context: ScheduleExecutionContext) => Promise<BackfillSummary[]>
}

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * Handler HTTP del schedule. Devuelve SIEMPRE un `Response` explícito, también
 * cuando falla un resumen (el `handleSchedule` del SDK devolvería 200 igual).
 */
export async function handleScheduleRequest(
  request: Request,
  options: ScheduleRequestOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env
  const gate = evaluateScheduleGate(env)
  // `in` en vez de `!gate.allowed`: el estrechamiento funciona igual y no
  // depende de que el lint use los mismos ajustes de TypeScript que el build.
  if ('code' in gate) {
    return json({ ok: false, code: gate.code, error: gate.detail, environment: gate.environment }, gate.status)
  }

  let metadata
  try {
    metadata = await parseScheduleEvent(request)
  } catch (error) {
    if (error instanceof ScheduleEventParseError) {
      return json({ ok: false, code: 'INVALID_SCHEDULE_EVENT', error: error.message }, 400)
    }
    return json({ ok: false, code: 'INVALID_SCHEDULE_EVENT', error: 'no se pudo leer el disparo' }, 500)
  }

  const { createLogger } = await import('./logger')
  const logger = options.logger ?? createLogger({ verbose: false })
  const now = options.now ? options.now() : new Date()

  try {
    const summaries = await (options.execute ?? defaultExecute)({ logger, now })
    const outcome = scheduleOutcome(summaries)
    logger.info('sincronización diaria finalizada', {
      status: outcome.status,
      schedule: metadata.name,
      executionId: metadata.executionId,
      scheduledAt: metadata.scheduledAt.toISOString(),
      ranAt: now.toISOString(),
      results: summaries.map((summary) => ({
        source: summary.source,
        days: summary.days,
        rows: summary.rows,
        ok: summary.ok,
        byStatus: summary.byStatus,
      })),
    })
    return json(
      {
        ok: outcome.status === 'ok',
        status: outcome.status,
        detail: outcome.detail,
        schedule: metadata.name,
        executionId: metadata.executionId,
        failures: outcome.failures,
      },
      outcome.httpStatus,
    )
  } catch (error) {
    // Los mensajes de `MarketingError` nunca incluyen tokens ni respuestas crudas.
    const message = error instanceof Error ? error.message.slice(0, 200) : 'error desconocido'
    const code =
      error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'ERROR'
    logger.error('sincronización diaria fallida', {
      schedule: metadata.name,
      executionId: metadata.executionId,
      detail: message,
    })
    return json({ ok: false, status: 'failed', code, error: message }, 500)
  }
}

/** Ejecución real: ventanas de 3 días de GA4 y 7 de Ads. */
async function defaultExecute({ logger, now }: ScheduleExecutionContext): Promise<BackfillSummary[]> {
  const { runCronSync } = await import('./cron')
  const { createRuntime } = await import('./runtime')
  const runtime = await createRuntime({
    source: 'all',
    timeZone: process.env.MARKETING_TZ ?? undefined,
    logger,
  })
  return runCronSync({ runtime, logger, now })
}
