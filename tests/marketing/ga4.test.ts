// @vitest-environment node
/**
 * Cliente GA4 contra un `fetch` guionizado: paginación por `limit`/`offset`,
 * validación de cabeceras, cupos, reintentos, umbral de privacidad y filtro de
 * eventos permitidos.
 */

import { describe, expect, it } from 'vitest'

import type { FetchLike } from '../../lib/marketing/google/auth'
import {
  ALLOWED_EVENTS,
  GA4_EVENT_PLANS,
  GA4_MAX_DIMENSIONS,
  GA4_MAX_PAGE_SIZE,
  createGa4Client,
  type Ga4Client,
} from '../../lib/marketing/google/ga4'
import { asMarketingError } from '../../lib/marketing/errors'

type Call = { url: string; method: string; body: any; headers: Record<string, string> }
type Reply = { status?: number; body: unknown }

function scripted(respond: (call: Call, index: number) => Reply) {
  const calls: Call[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      headers,
    }
    calls.push(call)
    const { status = 200, body } = respond(call, calls.length - 1)
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return { fetchImpl, calls }
}

/** Reintentos sin esperas reales. */
const FAST_RETRY = { attempts: 2, baseDelayMs: 1, jitterRatio: 0, sleep: async () => {} }

function client(fetchImpl: FetchLike, over: Record<string, unknown> = {}): Ga4Client {
  return createGa4Client({ propertyId: '390877072', fetch: fetchImpl, retry: FAST_RETRY, ...over })
}

const page = (rows: number, rowCount: number, options: Record<string, unknown> = {}) => ({
  dimensionHeaders: [{ name: 'date' }],
  metricHeaders: [{ name: 'sessions' }],
  rows: Array.from({ length: rows }, (_, index) => ({
    dimensionValues: [{ value: `2026-05-0${index + 1}` }],
    metricValues: [{ value: String((index + 1) * 10) }],
  })),
  rowCount,
  ...options,
})

describe('GA4 runReport', () => {
  it('pagina con limit/offset hasta agotar rowCount', async () => {
    const { fetchImpl, calls } = scripted((_, index) => ({ body: page(index === 0 ? 2 : 1, 3) }))
    const report = await client(fetchImpl, { pageSize: 2 }).runReport({
      dimensions: ['date'],
      metrics: ['sessions'],
      from: '2026-05-01',
      to: '2026-05-03',
    })

    expect(report.rows).toHaveLength(3)
    expect(report.rowCount).toBe(3)
    expect(report.limited).toBe(false)
    expect(report.notes).toEqual([])
    expect(calls).toHaveLength(2)
    expect(calls.map((call) => call.body.offset)).toEqual([0, 2])
    expect(calls[0].body.limit).toBe(2)
    expect(calls[0].body.dateRanges).toEqual([{ startDate: '2026-05-01', endDate: '2026-05-03' }])
    expect(calls[0].url).toContain('properties/390877072:runReport')
    expect(calls[0].body.dimensions).toEqual([{ name: 'date' }])
    expect(report.rows[0]).toEqual({ dimensions: { date: '2026-05-01' }, metrics: { sessions: '10' } })
  })

  it('no pide más de la página máxima de la API', async () => {
    const { fetchImpl, calls } = scripted(() => ({ body: page(1, 1) }))
    await client(fetchImpl).runReport({
      dimensions: ['date'],
      metrics: ['sessions'],
      from: '2026-05-01',
      to: '2026-05-01',
      limit: 500_000,
    })
    expect(calls[0].body.limit).toBe(GA4_MAX_PAGE_SIZE)
  })

  it('rechaza más de 9 dimensiones sin llamar a la API', async () => {
    const { fetchImpl, calls } = scripted(() => ({ body: page(0, 0) }))
    const dimensions = Array.from({ length: GA4_MAX_DIMENSIONS + 1 }, (_, index) => `d${index}`)
    await expect(
      client(fetchImpl).runReport({ dimensions, metrics: ['sessions'], from: '2026-05-01', to: '2026-05-01' }),
    ).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' })
    expect(calls).toHaveLength(0)
  })

  it('exige que las cabeceras coincidan con lo solicitado', async () => {
    const { fetchImpl } = scripted(() => ({
      body: { dimensionHeaders: [{ name: 'date' }], metricHeaders: [{ name: 'visits' }], rows: [], rowCount: 0 },
    }))
    await expect(
      client(fetchImpl).runReport({ dimensions: ['date'], metrics: ['sessions'], from: '2026-05-01', to: '2026-05-01' }),
    ).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' })
  })

  it('exige que cada fila traiga tantos valores como cabeceras', async () => {
    const { fetchImpl } = scripted(() => ({
      body: {
        dimensionHeaders: [{ name: 'date' }],
        metricHeaders: [{ name: 'sessions' }],
        rows: [{ dimensionValues: [{ value: '2026-05-01' }], metricValues: [] }],
        rowCount: 1,
      },
    }))
    await expect(
      client(fetchImpl).runReport({ dimensions: ['date'], metrics: ['sessions'], from: '2026-05-01', to: '2026-05-01' }),
    ).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' })
  })

  it('marca el informe como limitado si GA4 aplica umbral o pierde filas', async () => {
    const { fetchImpl } = scripted(() => ({
      body: page(1, 5, { metadata: { subjectToThresholding: true, dataLossFromOtherRow: true } }),
    }))
    const report = await client(fetchImpl).runReport({
      dimensions: ['date'],
      metrics: ['sessions'],
      from: '2026-05-01',
      to: '2026-05-01',
    })
    expect(report.limited).toBe(true)
    expect(report.notes.join(' ')).toContain('umbral de privacidad')
    expect(report.notes.join(' ')).toContain('(other)')
    expect(report.notes.join(' ')).toContain('5 filas')
  })

  it('reintenta un 429 y termina correctamente', async () => {
    const { fetchImpl, calls } = scripted((_, index) =>
      index === 0 ? { status: 429, body: { error: { message: 'quota exceeded' } } } : { body: page(1, 1) },
    )
    const report = await client(fetchImpl).runReport({
      dimensions: ['date'],
      metrics: ['sessions'],
      from: '2026-05-01',
      to: '2026-05-01',
    })
    expect(report.rows).toHaveLength(1)
    expect(calls).toHaveLength(2)
  })

  it('un 429 sin reintentos se marca como reintentable y con mensaje limpio', async () => {
    const { fetchImpl } = scripted(() => ({ status: 429, body: { error: { message: 'quota exceeded' } } }))
    const error = await client(fetchImpl, { retry: { attempts: 1, sleep: async () => {} } })
      .runReport({ dimensions: ['date'], metrics: ['sessions'], from: '2026-05-01', to: '2026-05-01' })
      .then(() => null, (reason) => asMarketingError(reason))

    expect(error?.code).toBe('API_LIMIT')
    expect(error?.retryable).toBe(true)
    expect(error?.message).toContain('quota exceeded')
  })

  it('un 403 no se reintenta', async () => {
    const { fetchImpl, calls } = scripted(() => ({ status: 403, body: { error: { message: 'forbidden' } } }))
    const error = await client(fetchImpl).runReport({
      dimensions: ['date'],
      metrics: ['sessions'],
      from: '2026-05-01',
      to: '2026-05-01',
    }).then(() => null, (reason) => asMarketingError(reason))

    expect(error?.code).toBe('API_ERROR')
    expect(error?.retryable).toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('un informe vacío no es un error', async () => {
    const { fetchImpl } = scripted(() => ({
      body: { dimensionHeaders: [{ name: 'date' }], metricHeaders: [{ name: 'sessions' }], rowCount: 0 },
    }))
    const report = await client(fetchImpl).runReport({
      dimensions: ['date'],
      metrics: ['sessions'],
      from: '2026-05-01',
      to: '2026-05-01',
    })
    expect(report.rows).toEqual([])
    expect(report.limited).toBe(false)
  })
})

describe('GA4 metadata y compatibilidad', () => {
  const metadata = {
    dimensions: [{ apiName: 'date' }, { apiName: 'pagePath' }],
    metrics: [{ apiName: 'sessions' }, { apiName: 'keyEvents' }],
  }

  it('lee el catálogo una sola vez y detecta lo que falta', async () => {
    const { fetchImpl, calls } = scripted(() => ({ body: metadata }))
    const ga4 = client(fetchImpl)

    expect(await ga4.metadata()).toEqual({ dimensions: ['date', 'pagePath'], metrics: ['sessions', 'keyEvents'] })
    await ga4.metadata()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('properties/390877072/metadata')

    const compatible = await ga4.checkCompatibility({ dimensions: ['date'], metrics: ['sessions'] })
    expect(compatible).toEqual({ ok: true, missingDimensions: [], missingMetrics: [] })

    const missing = await ga4.checkCompatibility({
      dimensions: ['date', 'customEvent:channel'],
      metrics: ['sessions', 'conversions'],
    })
    expect(missing.ok).toBe(false)
    expect(missing.missingDimensions).toEqual(['customEvent:channel'])
    expect(missing.missingMetrics).toEqual(['conversions'])
  })
})

describe('GA4 eventos permitidos', () => {
  it('el informe de atribución filtra por la lista permitida', async () => {
    const { fetchImpl, calls } = scripted(() => ({
      body: {
        dimensionHeaders: GA4_EVENT_PLANS[0].dimensions.map((name) => ({ name })),
        metricHeaders: GA4_EVENT_PLANS[0].metrics.map((metric) => ({ name: metric.candidates[0] })),
        rows: [],
        rowCount: 0,
      },
    }))

    await client(fetchImpl).runReport({
      dimensions: GA4_EVENT_PLANS[0].dimensions,
      metrics: GA4_EVENT_PLANS[0].metrics.map((metric) => metric.candidates[0]),
      from: '2026-05-01',
      to: '2026-05-01',
      dimensionFilter: GA4_EVENT_PLANS[0].dimensionFilter,
    })

    const filter = calls[0].body.dimensionFilter
    expect(filter.filter.fieldName).toBe('eventName')
    expect(filter.filter.inListFilter.caseSensitive).toBe(true)
    expect(filter.filter.inListFilter.values).toEqual([...ALLOWED_EVENTS])
    expect(filter.filter.inListFilter.values).toContain('lead_form_success')
    expect(filter.filter.inListFilter.values).toContain('click_whatsapp')
    expect(filter.filter.inListFilter.values).not.toContain('page_view')
    expect(filter.filter.inListFilter.values).not.toContain('session_start')
    expect(GA4_EVENT_PLANS[0].dimensions).toHaveLength(7)
    expect(GA4_EVENT_PLANS[0].dimensions.length).toBeLessThanOrEqual(GA4_MAX_DIMENSIONS)
    expect(GA4_EVENT_PLANS[1].optional).toBe(true)
  })
})
