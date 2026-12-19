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
  EVENT_BASE_DIMENSIONS,
  EVENTS_FILTER,
  GA4_MAX_DIMENSIONS,
  GA4_MAX_PAGE_SIZE,
  createGa4Client,
  createGa4Fetcher,
  eventsPlan,
  missingContextDimensions,
  type Ga4Client,
} from '../../lib/marketing/google/ga4'
import { DATASETS } from '../../lib/marketing/datasets'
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

describe('GA4 eventos: un único informe', () => {
  const ALL_DIMENSIONS = [
    'date',
    'eventName',
    'pagePath',
    'sessionSource',
    'sessionMedium',
    'sessionCampaignId',
    'sessionCampaignName',
    'customEvent:channel',
    'customEvent:location',
    'customEvent:form_name',
  ]
  const ALL_METRICS = ['eventCount', 'totalUsers', 'keyEvents']

  /** Respuesta con `count` filas, todas del mismo clic, con `eventCount = 1`. */
  const eventsResponse = (count: number) => ({
    dimensionHeaders: ALL_DIMENSIONS.map((name) => ({ name })),
    metricHeaders: ALL_METRICS.map((name) => ({ name })),
    rows: Array.from({ length: count }, () => ({
      dimensionValues: [
        { value: '20261216' },
        { value: 'click_whatsapp' },
        { value: '/contacto' },
        { value: 'google' },
        { value: 'cpc' },
        { value: '123' },
        { value: 'campana' },
        { value: 'organic' },
        { value: 'home_cta' },
        { value: 'lead_form_success' },
      ].map((item) => ({ value: item.value })),
      metricValues: ALL_METRICS.map((name) => ({ value: name === 'eventCount' ? '1' : '1' })),
    })),
    rowCount: count,
  })

  const metadataResponse = {
    dimensions: ALL_DIMENSIONS.map((apiName) => ({ apiName })),
    metrics: ALL_METRICS.map((apiName) => ({ apiName })),
  }

  it('pide un solo informe, sin `date`, con la lista permitida de eventos', async () => {
    const { fetchImpl, calls } = scripted((call) =>
      call.method === 'GET' ? { body: metadataResponse } : { body: eventsResponse(0) },
    )
    const fetcher = createGa4Fetcher(client(fetchImpl))
    await fetcher.fetch(DATASETS.ga4_events, '2026-12-16')

    const reports = calls.filter((call) => call.method === 'POST')
    expect(reports).toHaveLength(1)

    const dimensions = reports[0].body.dimensions.map((item: { name: string }) => item.name)
    expect(dimensions).toHaveLength(9)
    expect(dimensions).not.toContain('date')
    expect(dimensions).toContain('customEvent:form_name')
    // v2.2: `page_context` no la enviaba nadie; su hueco lo ocupa `form_name`.
    expect(dimensions).not.toContain('customEvent:page_context')
    expect(reports[0].body.dimensionFilter.filter.inListFilter.values).toEqual([...ALLOWED_EVENTS])
    expect(reports[0].body.dimensionFilter.filter.inListFilter.values).not.toContain('page_view')
  })

  it('diez clics reales siguen siendo diez (no se concatenan informes)', async () => {
    const { fetchImpl, calls } = scripted((call) =>
      call.method === 'GET' ? { body: metadataResponse } : { body: eventsResponse(10) },
    )
    const fetcher = createGa4Fetcher(client(fetchImpl))
    const result = await fetcher.fetch(DATASETS.ga4_events, '2026-12-16')

    expect(result.rows).toHaveLength(10)
    expect(result.rows.reduce((total, row) => total + Number(row.event_count), 0)).toBe(10)
    // Un único informe: nada de atribución + contexto sumados.
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1)
    for (const row of result.rows) {
      expect(row.event_name).toBe('click_whatsapp')
      expect(row.form_name).toBe('lead_form_success')
      expect(row.page_context).toBe('(not set)')
      expect(row.event_channel).toBe('organic')
      expect(row.event_location).toBe('home_cta')
      expect(row.page_path).toBe('/contacto')
    }
  })

  it('sin dimensiones personalizadas rellena el contexto con (not set)', async () => {
    const baseOnly = {
      dimensions: [
        'date',
        'eventName',
        'pagePath',
        'sessionSource',
        'sessionMedium',
        'sessionCampaignId',
        'sessionCampaignName',
      ].map((apiName) => ({ apiName })),
      metrics: [{ apiName: 'eventCount' }],
    }
    const { fetchImpl, calls } = scripted((call) =>
      call.method === 'GET'
        ? { body: baseOnly }
        : {
            body: {
              dimensionHeaders: ['eventName', 'pagePath', 'sessionSource', 'sessionMedium', 'sessionCampaignId', 'sessionCampaignName'].map((name) => ({ name })),
              metricHeaders: [{ name: 'eventCount' }],
              rows: [
                {
                  dimensionValues: ['click_doctoralia', '/', 'google', 'cpc', '1', 'c'].map((value) => ({ value })),
                  metricValues: [{ value: '3' }],
                },
              ],
              rowCount: 1,
            },
          },
    )
    const result = await createGa4Fetcher(client(fetchImpl)).fetch(DATASETS.ga4_events, '2026-11-01')

    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({
      event_name: 'click_doctoralia',
      event_count: 3,
      event_channel: '(not set)',
      event_location: '(not set)',
      page_context: '(not set)',
      form_name: '(not set)',
    })
    expect(result.notes?.some((note) => note.includes('desglose de contexto incompleto'))).toBe(true)
  })
})

describe('GA4 eventos permitidos (plan)', () => {
  it('la lista permitida es la misma en cualquier informe y página_view queda fuera', () => {
    const plan = eventsPlan([])
    expect(plan.dimensionFilter).toEqual(EVENTS_FILTER)
    expect(plan.dimensions).toEqual([...EVENT_BASE_DIMENSIONS])
    expect(plan.dimensions.length).toBeLessThanOrEqual(GA4_MAX_DIMENSIONS)

    const values = EVENTS_FILTER.filter.inListFilter.values
    expect(values).toEqual([...ALLOWED_EVENTS])
    expect(values).toContain('lead_form_success')
    expect(values).toContain('click_whatsapp')
    expect(values).not.toContain('page_view')
    expect(values).not.toContain('session_start')
  })

  it('incluye `form_submit`, que es el nombre real del envío en GA4', () => {
    // Regresión 1.6.14-B: sin `form_submit` los envíos de formulario no se
    // importaban y la conciliación GA4 ↔ Supabase daba cero.
    const values = EVENTS_FILTER.filter.inListFilter.values
    expect(values).toContain('form_submit')
    // Los nombres del dataLayer se siguen leyendo como diagnóstico, pero la
    // deduplicación (lib/marketing/conversions.ts) impide sumarlos dos veces.
    expect(values).toContain('lead_form_success')
    expect(values).toContain('free_call_form_success')
    expect(values.filter((event) => event === 'form_submit')).toHaveLength(1)
  })

  it('añade las dimensiones disponibles hasta el límite de nueve, con form_name primero', () => {
    const plan = eventsPlan([
      'eventName',
      'pagePath',
      'customEvent:channel',
      'customEvent:location',
      'customEvent:form_name',
      'customEvent:page_context',
    ])
    expect(plan.dimensions).toHaveLength(9)
    expect(plan.dimensions.slice(6)).toEqual([
      'customEvent:form_name',
      'customEvent:channel',
      'customEvent:location',
    ])
    // `page_context` ya no se pide ni aunque esté registrada.
    expect(plan.dimensions).not.toContain('customEvent:page_context')
    expect(missingContextDimensions(['customEvent:channel'])).toEqual(['customEvent:location'])
  })

  it('sin form_name en GA4 no lo inventa: escribe (not set) y no pide la dimensión', () => {
    const plan = eventsPlan(['eventName', 'pagePath', 'customEvent:channel', 'customEvent:location'])
    expect(plan.dimensions).toEqual([
      'eventName',
      'pagePath',
      'sessionSource',
      'sessionMedium',
      'sessionCampaignId',
      'sessionCampaignName',
      'customEvent:channel',
      'customEvent:location',
    ])
    const mapped = plan.map({
      dimensions: {
        eventName: 'form_submit',
        pagePath: '/contacto',
        sessionSource: 'google',
        sessionMedium: 'organic',
        sessionCampaignId: '',
        sessionCampaignName: '',
        channel: 'organic',
        location: 'home_cta',
      },
      metrics: { event_count: '4', total_users: '4', key_events: '0' },
    })
    expect(mapped.form_name).toBe('(not set)')
  })
})
