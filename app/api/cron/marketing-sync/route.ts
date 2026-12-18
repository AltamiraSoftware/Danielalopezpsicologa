/**
 * Cron privado de sincronización diaria (solo producción).
 *
 * Programado en `vercel.json` como `15 4 * * *`: el plan Hobby solo admite una
 * ejecución diaria y Vercel programa siempre en UTC, así que cae a las 05:15 en
 * horario de invierno y a las 06:15 en verano. No se exige la hora local exacta
 * (bastante es con que corra una vez al día); la idempotencia la garantizan el
 * `run_id` por (dataset, cuenta, día) y `mkt_publish`.
 *
 * Relee los últimos días CERRADOS: 3 días de GA4 (la atribución se ajusta
 * tarde) y 7 de Ads (las conversiones se atribuyen con retraso).
 *
 * Protegido con `CRON_SECRET` (cabecera `Authorization: Bearer *** que envía
 * Vercel Cron, o `x-cron-secret`). Nunca guarda datos personales ni respuestas
 * crudas de Google.
 */

import 'server-only'

import { evaluateCronGate, readProvidedSecret, runCronSync } from '@/lib/marketing/cron'
import { createLogger } from '@/lib/marketing/logger'
import { createRuntime } from '@/lib/marketing/runtime'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

async function handle(request: Request): Promise<Response> {
  const decision = evaluateCronGate({
    secret: process.env.CRON_SECRET,
    providedSecret: readProvidedSecret(request.headers),
    vercelEnv: process.env.VERCEL_ENV,
    allowOverride: process.env.MARKETING_CRON_ALLOW_LOCAL === 'true',
  })

  if (!decision.ok) return json({ ok: false, error: decision.error }, decision.status)

  const now = new Date()
  const logger = createLogger({ verbose: false })
  try {
    const runtime = await createRuntime({ source: 'all', timeZone: process.env.MARKETING_TZ ?? undefined, logger })
    const summaries = await runCronSync({ runtime, logger, now })
    const ok = summaries.every((summary) => summary.ok)
    logger.info('sincronización diaria finalizada', { ok })
    return json(
      {
        ok,
        ranAt: now.toISOString(),
        results: summaries.map((summary) => ({
          source: summary.source,
          days: summary.days,
          rows: summary.rows,
          ok: summary.ok,
          byStatus: summary.byStatus,
          failures: summary.failures.map((failure) => ({
            dataset: failure.dataset,
            day: failure.day,
            status: failure.status,
            errorCode: failure.errorCode ?? null,
          })),
        })),
      },
      ok ? 200 : 207,
    )
  } catch (error) {
    // Los mensajes de `MarketingError` nunca incluyen tokens ni respuestas crudas.
    const message = error instanceof Error ? error.message.slice(0, 200) : 'error desconocido'
    logger.error('sincronización diaria fallida', { detail: message })
    return json({ ok: false, error: message }, 500)
  }
}

export async function GET(request: Request): Promise<Response> {
  return handle(request)
}

export async function POST(request: Request): Promise<Response> {
  return handle(request)
}
