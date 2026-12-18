/**
 * Sincronización diaria de marketing — **Vercel Schedule sobre una función
 * privada**.
 *
 * Programado en `vercel.json` como `15 4 * * *` en UTC (05:15 en invierno y
 * 06:15 en verano, `Europe/Madrid`). El plan Hobby solo admite una ejecución
 * diaria y Vercel programa siempre en UTC, así que no se exige la hora local
 * exacta; la idempotencia la garantizan el `run_id` por (dataset, cuenta, día)
 * y `mkt_publish`.
 *
 * El handler va envuelto en `handleSchedule`: la función declara el disparador
 * `schedule/v1beta`, **no tiene URL pública** y solo el programador de Vercel
 * puede invocarla. Por eso no hay `CRON_SECRET` que guardar ni rotar, y las
 * cabeceras de CloudEvent (`ce-*`) identifican la ejecución (`metadata`).
 *
 * Relee los últimos días CERRADOS: 3 días de GA4 (la atribución se ajusta
 * tarde) y 7 de Ads (las conversiones se atribuyen con retraso).
 *
 * Nunca guarda datos personales ni respuestas crudas de Google.
 */

import 'server-only'

import { handleSchedule } from '@vercel/schedules'

import { runCronSync } from '@/lib/marketing/cron'
import { createLogger } from '@/lib/marketing/logger'
import { createRuntime } from '@/lib/marketing/runtime'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

export const POST = handleSchedule(async (metadata) => {
  const now = new Date()
  const logger = createLogger({ verbose: false })
  try {
    const runtime = await createRuntime({
      source: 'all',
      timeZone: process.env.MARKETING_TZ ?? undefined,
      logger,
    })
    const summaries = await runCronSync({ runtime, logger, now })
    const ok = summaries.every((summary) => summary.ok)
    logger.info('sincronización diaria finalizada', {
      ok,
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
  } catch (error) {
    // Los mensajes de `MarketingError` nunca incluyen tokens ni respuestas crudas.
    const message = error instanceof Error ? error.message.slice(0, 200) : 'error desconocido'
    logger.error('sincronización diaria fallida', {
      schedule: metadata.name,
      executionId: metadata.executionId,
      detail: message,
    })
    // Se relanza para que la ejecución quede como 500 en el historial de Vercel.
    throw error
  }
})
