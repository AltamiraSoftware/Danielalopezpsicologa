// @vitest-environment node
/**
 * Puerta de entrada del schedule (Tareas 1.6.14-B, puntos 9 y 10).
 *
 * Estos tests son los que impiden que vuelva a colarse la idea de que «la
 * función no tiene URL pública»: la ruta de Next sí es alcanzable y las
 * cabeceras CloudEvent se pueden escribir a mano, así que lo que de verdad
 * separa producción de preview es `VERCEL_ENV`.
 */

import { describe, expect, it, vi } from 'vitest'

import type { BackfillSummary } from '../../lib/marketing/backfill'
import { getMarketingEnv } from '../../lib/marketing/env'
import { MarketingError } from '../../lib/marketing/errors'
import { createMemoryLogger } from '../../lib/marketing/logger'
import { evaluateScheduleGate, handleScheduleRequest, scheduleOutcome } from '../../lib/marketing/schedule'
import type { SyncResult, SyncStatus } from '../../lib/marketing/sync'

const EMPTY_STATUS: Record<SyncStatus, number> = {
  success: 0,
  skipped: 0,
  'dry-run': 0,
  'review-empty': 0,
  stale: 0,
  error: 0,
  partial: 0,
}

/**
 * Entorno COMPLETO y válido: si el 403 de preview dependiera de que falten
 * credenciales, este test no probaría nada.
 */
const FULL_ENV: Record<string, string> = {
  VERCEL_ENV: 'preview',
  NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijkl.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_0123456789abcdefghijklmnop',
  GOOGLE_CLOUD_PROJECT_ID: 'altamira-marketing',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: 'altamira-hermes@altamira-marketing.iam.gserviceaccount.com',
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\n[REDACTED]\n-----END PRIVATE KEY-----',
  GA4_PROPERTY_ID: '537600524',
  GOOGLE_ADS_CUSTOMER_ID: '3691052546',
}

function failure(status: SyncStatus, dataset = 'ga4_events'): SyncResult {
  return {
    dataset: dataset as SyncResult['dataset'],
    day: '2026-12-16',
    status,
    rows: 0,
    written: 0,
    duplicates: 0,
    runId: 12,
    limited: false,
    durationMs: 5,
  }
}

function summary(overrides: Partial<BackfillSummary> = {}): BackfillSummary {
  return {
    source: 'ga4',
    dryRun: false,
    days: 3,
    datasets: ['ga4_events'],
    results: [],
    byStatus: { ...EMPTY_STATUS, success: 3 },
    failures: [],
    rows: 120,
    ok: true,
    skippedFuture: [],
    summaries: [],
    ...overrides,
  }
}

const HEADERS: Record<string, string> = {
  'ce-specversion': '1.0',
  'ce-type': 'com.vercel.schedule.v1beta',
  'ce-source': 'vercel-schedules',
  'ce-id': 'exec_01HXYZ',
  'ce-vssscheduledat': '2026-12-19T04:15:00.000Z',
  'ce-vssscheduleid': 'sched_abc',
  'ce-vssschedulename': 'marketing-sync',
  'ce-vssnamespace': 'danielalopezpsicologa',
  'ce-vssschedulesource': 'api/cron/marketing-sync',
  'ce-vssexpression': '15 4 * * *',
}

function scheduleRequest(headers: Record<string, string> = HEADERS): Request {
  return new Request('https://www.danielalopezpsicologa.es/api/cron/marketing-sync', {
    method: 'POST',
    headers,
  })
}

describe('schedule · puerta de entorno', () => {
  it('solo permite producción', () => {
    expect(evaluateScheduleGate({ VERCEL_ENV: 'production' })).toEqual({
      allowed: true,
      environment: 'production',
    })
  })

  it('rechaza preview aunque TODAS las variables de entorno estén cargadas', () => {
    // Las credenciales son válidas: la validación de entorno no lanza.
    expect(() => getMarketingEnv({ need: ['supabase', 'ga4', 'ads'], source: FULL_ENV })).not.toThrow()

    const gate = evaluateScheduleGate(FULL_ENV)
    expect(gate.allowed).toBe(false)
    expect(gate).toMatchObject({ status: 403, code: 'NOT_PRODUCTION', environment: 'preview' })
  })

  it('rechaza desarrollo, entornos desconocidos y VERCEL_ENV ausente', () => {
    for (const environment of ['development', 'preview', 'staging', 'PRODUCTION ', '']) {
      expect(evaluateScheduleGate({ ...FULL_ENV, VERCEL_ENV: environment }).allowed).toBe(false)
    }
    const missing = { ...FULL_ENV }
    delete (missing as Record<string, string | undefined>).VERCEL_ENV
    expect(evaluateScheduleGate(missing)).toMatchObject({ allowed: false, environment: null })
  })
})

describe('schedule · preview no puede iniciar escrituras', () => {
  it('responde 403 en preview y no llega a ejecutar nada', async () => {
    const execute = vi.fn().mockResolvedValue([summary()])
    const logger = createMemoryLogger()

    const response = await handleScheduleRequest(scheduleRequest(), {
      env: FULL_ENV,
      logger,
      execute,
    })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ ok: false, code: 'NOT_PRODUCTION', environment: 'preview' })
    // Lo importante: no se crea runtime, no se leen APIs y no se escribe nada.
    expect(execute).not.toHaveBeenCalled()
  })

  it('responde 403 incluso con un disparo CloudEvent perfectamente formado', async () => {
    const execute = vi.fn().mockResolvedValue([])
    const response = await handleScheduleRequest(scheduleRequest(), { env: FULL_ENV, execute })
    expect(response.status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('schedule · peticiones que no son un disparo', () => {
  it('producción sin cabeceras CloudEvent devuelve 400 y no ejecuta', async () => {
    const execute = vi.fn().mockResolvedValue([summary()])
    const response = await handleScheduleRequest(scheduleRequest({}), {
      env: { ...FULL_ENV, VERCEL_ENV: 'production' },
      execute,
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ ok: false, code: 'INVALID_SCHEDULE_EVENT' })
    expect(execute).not.toHaveBeenCalled()
  })

  it('una cabecera con formato inválido se rechaza antes de escribir', async () => {
    const execute = vi.fn().mockResolvedValue([summary()])
    const response = await handleScheduleRequest(
      scheduleRequest({ ...HEADERS, 'ce-type': 'com.otra.cosa' }),
      { env: { ...FULL_ENV, VERCEL_ENV: 'production' }, execute },
    )
    expect(response.status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('schedule · estado cuando un resumen falla', () => {
  const PROD = { ...FULL_ENV, VERCEL_ENV: 'production' }

  it('todo correcto → 200 y status ok', async () => {
    const response = await handleScheduleRequest(scheduleRequest(), {
      env: PROD,
      logger: createMemoryLogger(),
      execute: async () => [summary({ source: 'ga4' }), summary({ source: 'google_ads' })],
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, status: 'ok' })
  })

  it('un dataset falla → 500 y status partial (nunca 200)', async () => {
    const execute = async () => [
      summary({ source: 'ga4' }),
      summary({
        source: 'google_ads',
        days: 7,
        ok: false,
        byStatus: { ...EMPTY_STATUS, success: 6, error: 1 },
        failures: [failure('error', 'ads_campaigns')],
      }),
    ]
    const logger = createMemoryLogger()
    const response = await handleScheduleRequest(scheduleRequest(), { env: PROD, logger, execute })

    expect(response.status).toBe(500)
    const body = (await response.json()) as { ok: boolean; status: string; failures: unknown[] }
    expect(body.ok).toBe(false)
    expect(body.status).toBe('partial')
    expect(body.failures).toHaveLength(1)
    expect(logger.lines.map((line) => line.message)).toContain('sincronización diaria finalizada')
  })

  it('fallan todas las tandas → 500 y status failed', async () => {
    const response = await handleScheduleRequest(scheduleRequest(), {
      env: PROD,
      logger: createMemoryLogger(),
      execute: async () => [
        summary({ source: 'ga4', ok: false, byStatus: { ...EMPTY_STATUS, partial: 3 }, failures: [failure('partial')] }),
        summary({
          source: 'google_ads',
          ok: false,
          byStatus: { ...EMPTY_STATUS, error: 7 },
          failures: [failure('error', 'ads_campaigns')],
        }),
      ],
    })
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ ok: false, status: 'failed' })
  })

  it('un fallo de datos parciales dentro de la tanda también da 500', async () => {
    const response = await handleScheduleRequest(scheduleRequest(), {
      env: PROD,
      logger: createMemoryLogger(),
      execute: async () => [
        summary({ source: 'ga4', ok: false, byStatus: { ...EMPTY_STATUS, success: 2, partial: 1 }, failures: [failure('partial')] }),
      ],
    })
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ status: 'failed' })
  })

  it('una excepción devuelve 500 con el código, sin filtrar secretos', async () => {
    const response = await handleScheduleRequest(scheduleRequest(), {
      env: PROD,
      logger: createMemoryLogger(),
      execute: async () => {
        throw new MarketingError('CONFIG_MISSING', 'faltan variables de entorno para supabase: SUPABASE_SECRET_KEY')
      },
    })
    expect(response.status).toBe(500)
    const text = await response.text()
    expect(text).toContain('CONFIG_MISSING')
    expect(text).not.toMatch(/sb_secret_|BEGIN PRIVATE KEY/)
  })

  it('sin datasets procesados el resultado no puede ser un éxito', () => {
    expect(scheduleOutcome([])).toMatchObject({ status: 'failed', httpStatus: 500 })
  })

  it('el estado por tanda se resume sin duplicar entradas', () => {
    const outcome = scheduleOutcome([
      summary({ source: 'ga4', ok: false, failures: [failure('error'), failure('partial')] }),
      summary({ source: 'google_ads', ok: false, failures: [failure('error', 'ads_campaigns')] }),
    ])
    expect(outcome.status).toBe('failed')
    expect(outcome.detail).toContain('error')
    expect(outcome.detail).toContain('partial')
  })
})
