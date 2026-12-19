/**
 * Reglas del cron de sincronización, separadas del endpoint para poder
 * probarlas sin arrancar Next.
 *
 * Desde la migración a **Vercel Schedules** el endpoint se invoca con el
 * disparador `schedule/v1beta` y no hay secreto que comprobar: la puerta es el
 * entorno (`VERCEL_ENV=production`, ver `lib/marketing/schedule.ts`), porque la
 * ruta de Next sigue siendo alcanzable y las cabeceras CloudEvent se pueden
 * escribir a mano.
 *
 * - Sin comprobación de hora local: el plan Hobby solo admite **una** ejecución
 *   diaria y Vercel programa siempre en UTC, así que `15 4 * * *` cae a las
 *   05:15 en horario de invierno y a las 06:15 en verano. Exigir la hora local
 *   exacta haría que la mitad del año no se ejecutara nada, y un reintento o un
 *   arranque con retraso quedaría descartado. La idempotencia la garantizan el
 *   `run_id` por (dataset, cuenta, día) y `mkt_publish`.
 */

import { runIncremental, type BackfillSummary } from './backfill'
import type { Logger } from './logger'
import type { Runtime } from './runtime'

/** Días cerrados que se releen en cada ejecución. */
export const GA4_DAYS = 3
export const ADS_DAYS = 7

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
