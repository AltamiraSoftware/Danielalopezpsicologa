/**
 * Sincronización diaria de marketing — **Vercel Schedule** sobre esta ruta.
 *
 * Programado en `vercel.json` como `15 4 * * *` en UTC (05:15 en invierno y
 * 06:15 en verano, `Europe/Madrid`). El plan Hobby solo admite una ejecución
 * diaria y Vercel programa siempre en UTC, así que no se exige la hora local
 * exacta; la idempotencia la garantizan el `run_id` por (dataset, cuenta, día)
 * y `mkt_publish`.
 *
 * **Esta ruta sí es alcanzable por HTTP**: es una ruta de Next, y el disparador
 * `schedule/v1beta` no la oculta. Las cabeceras CloudEvent que exige
 * `@vercel/schedules` se validan en forma, no en firma, así que cualquiera
 * podría escribirlas a mano. Por eso la puerta real es el entorno: solo
 * `VERCEL_ENV=production` ejecuta (ver `lib/marketing/schedule.ts`). Un
 * despliegue de preview responde 403 aunque tenga todas las variables cargadas.
 *
 * Relee los últimos días CERRADOS: 3 días de GA4 (la atribución se ajusta
 * tarde) y 7 de Ads (las conversiones se atribuyen con retraso).
 *
 * Nunca guarda datos personales ni respuestas crudas de Google.
 */

import 'server-only'

import { handleScheduleRequest } from '@/lib/marketing/schedule'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

export function POST(request: Request): Promise<Response> {
  return handleScheduleRequest(request, { env: process.env })
}
