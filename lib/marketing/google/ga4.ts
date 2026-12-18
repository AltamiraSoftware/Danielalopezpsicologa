/**
 * Cliente de Google Analytics Data API (GA4) — solo lectura.
 *
 * - `runReport` con paginación por `limit`/`offset` hasta agotar `rowCount`.
 * - Validación de esquema: las cabeceras devueltas deben coincidir con las
 *   dimensiones y métricas solicitadas; cada fila debe traer tantos valores como
 *   cabeceras.
 * - `metadata` + `checkCompatibility`: se comprueba qué dimensiones y métricas
 *   existen antes de consultar (por ejemplo, las dimensiones personalizadas
 *   `customEvent:*` solo aparecen si están registradas en GA4).
 * - Reintentos con backoff + jitter ante 429 / 5xx.
 *
 * Límite respetado: máximo 9 dimensiones por informe, `date` incluida.
 */

import { MarketingError } from '../errors'
import { isRetryableHttpStatus, withRetry, type RetryOptions } from '../retry'
import type { FetchLike } from './auth'
import { NOT_SET, dim, idText, nonNegativeInt, numeric8, publicPath } from '../normalize'
import type { DatasetDescriptor, DatasetName } from '../datasets'
import type { DatasetFetcher, FetchedDataset } from '../sync'
import type { Logger } from '../logger'

export const GA4_MAX_DIMENSIONS = 9
export const GA4_MAX_PAGE_SIZE = 100_000

/**
 * Eventos que se importan a `mkt_ga4_events`: conversiones y diagnóstico.
 * Se excluyen los eventos automáticos (`page_view`, `session_start`, …) porque
 * el tráfico ya se mide en `ga4_pages`, `ga4_traffic` y `ga4_totals`.
 */
export const ALLOWED_EVENTS = [
  // Conversiones
  'lead_form_success',
  'free_call_form_success',
  // Intentos y errores de formulario (diagnóstico de fricción)
  'form_submit_attempt',
  'form_submit_error',
  'form_validation_error',
  'free_call_form_submit_attempt',
  'free_call_form_submit_error',
  'free_call_form_validation_error',
  // Interacción con canales y CTAs
  'click_contact_form',
  'click_doctoralia',
  'click_free_call',
  'click_google_maps',
  'click_google_reviews',
  'click_instagram',
  'click_prices',
  'click_treatment_card',
  'click_whatsapp',
  'view_google_map',
  'open_free_call_form',
  'close_free_call_form',
] as const

export type Ga4Request = {
  dimensions: readonly string[]
  metrics: readonly string[]
  from: string
  to: string
  limit?: number
  offset?: number
  dimensionFilter?: unknown
  keepEmptyRows?: boolean
}

export type Ga4Row = {
  dimensions: Record<string, string>
  metrics: Record<string, string>
}

export type Ga4Report = {
  dimensions: string[]
  metrics: string[]
  rows: Ga4Row[]
  /** Filas que la API dice que existen para la consulta. */
  rowCount: number
  /** Datos incompletos: muestreo, umbral de cardinalidad o cupo agotado. */
  limited: boolean
  notes: string[]
  currencyCode: string | null
}

export type Ga4Compatibility = {
  ok: boolean
  missingDimensions: string[]
  missingMetrics: string[]
}

export type Ga4Client = {
  propertyId: string
  runReport: (request: Ga4Request) => Promise<Ga4Report>
  metadata: () => Promise<{ dimensions: string[]; metrics: string[] }>
  checkCompatibility: (required: {
    dimensions: readonly string[]
    metrics: readonly string[]
  }) => Promise<Ga4Compatibility>
}

type Ga4ResponseRow = {
  dimensionValues?: Array<{ value?: string | null }>
  metricValues?: Array<{ value?: string | null }>
}

type Ga4Response = {
  dimensionHeaders?: Array<{ name?: string }>
  metricHeaders?: Array<{ name?: string }>
  rows?: Ga4ResponseRow[]
  rowCount?: number
  metadata?: {
    currencyCode?: string
    dataLossFromOtherRow?: boolean
    subjectToThresholding?: boolean
  }
  error?: { code?: number; message?: string; status?: string }
}

export type Ga4ClientOptions = {
  propertyId: string
  /** `fetch` ya autorizado (ver `authorizedFetch`). */
  fetch: FetchLike
  baseUrl?: string
  pageSize?: number
  maxPages?: number
  retry?: RetryOptions
  logger?: Logger
}

const DEFAULT_BASE_URL = 'https://analyticsdata.googleapis.com/v1beta'

/** Mensaje limpio de un error de Google: `message` y, si viene, el `status`. */
function errorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const error = (payload as { error?: { message?: string; status?: string } }).error
    const parts = [error?.message, error?.status ? `(${error.status})` : null].filter(Boolean)
    if (parts.length > 0) return parts.join(' ')
  }
  return fallback
}

export function createGa4Client(options: Ga4ClientOptions): Ga4Client {
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL
  const pageSize = Math.min(options.pageSize ?? GA4_MAX_PAGE_SIZE, GA4_MAX_PAGE_SIZE)
  const maxPages = options.maxPages ?? 50
  const property = `properties/${options.propertyId}`
  let metadataCache: { dimensions: string[]; metrics: string[] } | null = null

  async function post(path: string, body: unknown): Promise<Ga4Response> {
    return withRetry(
      async () => {
        const response = await options.fetch(`${baseUrl}/${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })

        if (!response.ok) {
          const text = await response.text().catch(() => '')
          let payload: unknown = null
          try {
            payload = JSON.parse(text)
          } catch {
            payload = null
          }
          const message = errorMessage(payload, text.slice(0, 200))
          throw new MarketingError(
            response.status === 429 ? 'API_LIMIT' : 'API_ERROR',
            `GA4 ${response.status}: ${message}`,
            {
              retryable: isRetryableHttpStatus(response.status),
              details: { status: response.status },
            },
          )
        }

        return (await response.json()) as Ga4Response
      },
      options.retry,
    )
  }

  async function request(request: Ga4Request): Promise<Ga4Report> {
    if (request.dimensions.length > GA4_MAX_DIMENSIONS) {
      throw new MarketingError(
        'SCHEMA_MISMATCH',
        `GA4 admite ${GA4_MAX_DIMENSIONS} dimensiones por informe; se pidieron ${request.dimensions.length}`,
        { details: { requested: request.dimensions.length } },
      )
    }

    const limit = Math.min(request.limit ?? pageSize, GA4_MAX_PAGE_SIZE)
    const notes: string[] = []
    const rows: Ga4Row[] = []
    let offset = request.offset ?? 0
    let expectedRowCount = 0
    let limited = false
    let currencyCode: string | null = null

    for (let page = 0; page < maxPages; page += 1) {
      const payload = await post(`${property}:runReport`, {
        dateRanges: [{ startDate: request.from, endDate: request.to }],
        dimensions: request.dimensions.map((name) => ({ name })),
        metrics: request.metrics.map((name) => ({ name })),
        limit,
        offset,
        keepEmptyRows: request.keepEmptyRows ?? false,
        ...(request.dimensionFilter ? { dimensionFilter: request.dimensionFilter } : {}),
      })

      const dimensionNames = (payload.dimensionHeaders ?? []).map((header) => header.name ?? '')
      const metricNames = (payload.metricHeaders ?? []).map((header) => header.name ?? '')

      if (page === 0) {
        const missingDimensions = request.dimensions.filter((name) => !dimensionNames.includes(name))
        const missingMetrics = request.metrics.filter((name) => !metricNames.includes(name))
        if (missingDimensions.length > 0 || missingMetrics.length > 0) {
          throw new MarketingError('SCHEMA_MISMATCH', 'GA4 devolvió cabeceras distintas a las solicitadas', {
            details: {
              missingDimensions: missingDimensions.join(',') || null,
              missingMetrics: missingMetrics.join(',') || null,
            },
          })
        }
        expectedRowCount = payload.rowCount ?? 0
        currencyCode = payload.metadata?.currencyCode ?? null
        if (payload.metadata?.subjectToThresholding) {
          limited = true
          notes.push('GA4 aplicó umbral de privacidad (subjectToThresholding)')
        }
        if (payload.metadata?.dataLossFromOtherRow) {
          limited = true
          notes.push('GA4 agrupó filas de baja cardinalidad en "(other)" (dataLossFromOtherRow)')
        }
      }

      const pageRows = payload.rows ?? []
      for (const row of pageRows) {
        const dimensionValues = row.dimensionValues ?? []
        const metricValues = row.metricValues ?? []
        if (dimensionValues.length !== dimensionNames.length || metricValues.length !== metricNames.length) {
          throw new MarketingError('SCHEMA_MISMATCH', 'GA4 devolvió una fila con un número de valores inesperado', {
            details: {
              dimensionValues: dimensionValues.length,
              metricValues: metricValues.length,
            },
          })
        }
        rows.push({
          dimensions: Object.fromEntries(
            dimensionNames.map((name, index) => [name, dimensionValues[index]?.value ?? '']),
          ),
          metrics: Object.fromEntries(
            metricNames.map((name, index) => [name, metricValues[index]?.value ?? '']),
          ),
        })
      }

      if (pageRows.length < limit) break
      offset += pageRows.length
      if (expectedRowCount > 0 && offset >= expectedRowCount) break

      if (page === maxPages - 1) {
        throw new MarketingError(
          'API_LIMIT',
          `paginación incompleta tras ${maxPages} páginas (${rows.length} de ${expectedRowCount} filas)`,
          { details: { pages: maxPages, rows: rows.length, rowCount: expectedRowCount } },
        )
      }
    }

    if (expectedRowCount > 0 && rows.length < expectedRowCount) {
      limited = true
      notes.push(`GA4 informó de ${expectedRowCount} filas y se recibieron ${rows.length}`)
    }

    return {
      dimensions: request.dimensions.slice(),
      metrics: request.metrics.slice(),
      rows,
      rowCount: expectedRowCount,
      limited,
      notes,
      currencyCode,
    }
  }

  async function metadata(): Promise<{ dimensions: string[]; metrics: string[] }> {
    if (metadataCache) return metadataCache
    const response = await withRetry(
      async () => {
        const result = await options.fetch(`${baseUrl}/${property}/metadata`, { method: 'GET' })
        if (!result.ok) {
          // Se lee el cuerpo para poder decir POR QUÉ falla (permisos, API no
          // habilitada, propiedad inexistente) sin volcar la respuesta entera.
          const text = await result.text().catch(() => '')
          let payload: unknown = null
          try {
            payload = JSON.parse(text)
          } catch {
            payload = null
          }
          throw new MarketingError(
            result.status === 429 ? 'API_LIMIT' : 'API_ERROR',
            `GA4 metadata ${result.status}: ${errorMessage(payload, text.slice(0, 200))}`,
            {
              retryable: isRetryableHttpStatus(result.status),
              details: { status: result.status },
            },
          )
        }
        return (await result.json()) as {
          dimensions?: Array<{ apiName?: string }>
          metrics?: Array<{ apiName?: string }>
        }
      },
      options.retry,
    )

    metadataCache = {
      dimensions: (response.dimensions ?? []).map((item) => item.apiName ?? '').filter(Boolean),
      metrics: (response.metrics ?? []).map((item) => item.apiName ?? '').filter(Boolean),
    }
    return metadataCache
  }

  async function checkCompatibility(required: {
    dimensions: readonly string[]
    metrics: readonly string[]
  }): Promise<Ga4Compatibility> {
    const available = await metadata()
    const missingDimensions = required.dimensions.filter((name) => !available.dimensions.includes(name))
    const missingMetrics = required.metrics.filter((name) => !available.metrics.includes(name))
    return {
      ok: missingDimensions.length === 0 && missingMetrics.length === 0,
      missingDimensions,
      missingMetrics,
    }
  }

  return { propertyId: options.propertyId, runReport: request, metadata, checkCompatibility }
}

// ---------------------------------------------------------------------------
// Planes por dataset
// ---------------------------------------------------------------------------

type MetricSpec = {
  /** Columna del contrato. */
  column: string
  /** Nombres posibles en la API, en orden de preferencia. */
  candidates: readonly string[]
  /** Valor a escribir si ninguna variante está disponible (métrica opcional). */
  ifMissing?: string
}

type Ga4Plan = {
  dataset: Extract<DatasetName, `ga4_${string}`>
  dimensions: readonly string[]
  metrics: readonly MetricSpec[]
  dimensionFilter?: unknown
  /** Si falla o no está disponible, se omite con una nota en vez de abortar. */
  optional?: boolean
  map: (row: Ga4Row) => Record<string, unknown>
}

const sumEvents = (rows: readonly Record<string, unknown>[], column: string) =>
  rows.reduce((total, row) => total + Number(row[column] ?? 0), 0)

const toInt = (value: unknown) => nonNegativeInt(value)
const toDecimal = (value: unknown) => numeric8(value)

/** `screenPageViews` es el nombre actual; `screenPageViewsPerSession` no aplica. */
const METRIC_VIEWS: MetricSpec = { column: 'views', candidates: ['screenPageViews'] }
const METRIC_KEY_EVENTS: MetricSpec = {
  column: 'key_events',
  candidates: ['keyEvents', 'conversions'],
  ifMissing: '0.00000000',
}

export const GA4_PLANS: readonly Ga4Plan[] = [
  {
    dataset: 'ga4_totals',
    dimensions: ['date'],
    metrics: [
      { column: 'sessions', candidates: ['sessions'] },
      { column: 'active_users', candidates: ['activeUsers', 'totalUsers'] },
      { column: 'new_users', candidates: ['newUsers'] },
      { column: 'engaged_sessions', candidates: ['engagedSessions'] },
      METRIC_VIEWS,
      METRIC_KEY_EVENTS,
    ],
    map: (row) => ({
      sessions: toInt(row.metrics.sessions),
      active_users: toInt(row.metrics.active_users),
      new_users: toInt(row.metrics.new_users),
      engaged_sessions: toInt(row.metrics.engaged_sessions),
      views: toInt(row.metrics.views),
      key_events: toDecimal(row.metrics.key_events),
    }),
  },
  {
    dataset: 'ga4_traffic',
    dimensions: [
      'date',
      'sessionSource',
      'sessionMedium',
      'sessionDefaultChannelGroup',
      'sessionCampaignId',
      'sessionCampaignName',
    ],
    metrics: [
      { column: 'sessions', candidates: ['sessions'] },
      { column: 'engaged_sessions', candidates: ['engagedSessions'] },
      METRIC_VIEWS,
      METRIC_KEY_EVENTS,
      { column: 'active_users', candidates: ['activeUsers', 'totalUsers'] },
      { column: 'new_users', candidates: ['newUsers'] },
    ],
    map: (row) => ({
      source: dim(row.dimensions.sessionSource),
      medium: dim(row.dimensions.sessionMedium),
      channel_group: dim(row.dimensions.sessionDefaultChannelGroup),
      campaign_id: idText(row.dimensions.sessionCampaignId),
      campaign_name: dim(row.dimensions.sessionCampaignName),
      sessions: toInt(row.metrics.sessions),
      engaged_sessions: toInt(row.metrics.engaged_sessions),
      views: toInt(row.metrics.views),
      key_events: toDecimal(row.metrics.key_events),
      active_users: toInt(row.metrics.active_users),
      new_users: toInt(row.metrics.new_users),
    }),
  },
  {
    dataset: 'ga4_landings',
    dimensions: ['date', 'landingPagePlusQueryString', 'sessionDefaultChannelGroup', 'sessionCampaignId'],
    metrics: [
      { column: 'sessions', candidates: ['sessions'] },
      { column: 'engaged_sessions', candidates: ['engagedSessions'] },
      METRIC_KEY_EVENTS,
    ],
    map: (row) => ({
      landing_path: publicPath(row.dimensions.landingPagePlusQueryString),
      channel_group: dim(row.dimensions.sessionDefaultChannelGroup),
      campaign_id: idText(row.dimensions.sessionCampaignId),
      sessions: toInt(row.metrics.sessions),
      engaged_sessions: toInt(row.metrics.engaged_sessions),
      key_events: toDecimal(row.metrics.key_events),
    }),
  },
  {
    dataset: 'ga4_pages',
    dimensions: ['date', 'pagePath'],
    metrics: [
      METRIC_VIEWS,
      { column: 'active_users', candidates: ['activeUsers', 'totalUsers'] },
    ],
    map: (row) => ({
      page_path: publicPath(row.dimensions.pagePath),
      views: toInt(row.metrics.views),
      active_users: toInt(row.metrics.active_users),
    }),
  },
]

/** Informe de atribución de eventos (canal de campaña). */
const EVENTS_ATTRIBUTION_PLAN: Ga4Plan = {
  dataset: 'ga4_events',
  dimensions: [
    'date',
    'eventName',
    'pagePath',
    'sessionSource',
    'sessionMedium',
    'sessionCampaignId',
    'sessionCampaignName',
  ],
  metrics: [
    { column: 'event_count', candidates: ['eventCount'] },
    { column: 'total_users', candidates: ['totalUsers', 'activeUsers'] },
    METRIC_KEY_EVENTS,
  ],
  dimensionFilter: {
    filter: {
      fieldName: 'eventName',
      inListFilter: { values: ALLOWED_EVENTS, caseSensitive: true },
    },
  },
  map: (row) => ({
    event_name: dim(row.dimensions.eventName),
    page_path: publicPath(row.dimensions.pagePath),
    source: dim(row.dimensions.sessionSource),
    medium: dim(row.dimensions.sessionMedium),
    campaign_id: idText(row.dimensions.sessionCampaignId),
    campaign_name: dim(row.dimensions.sessionCampaignName),
    event_channel: NOT_SET,
    event_location: NOT_SET,
    page_context: NOT_SET,
    event_count: toInt(row.metrics.event_count),
    total_users: toInt(row.metrics.total_users),
    key_events: toDecimal(row.metrics.key_events),
  }),
}

/**
 * Informe de contexto: `data-channel`, `data-location` y `data-page` que envía el
 * sitio en cada evento. Requiere que los tres parámetros estén registrados como
 * dimensiones personalizadas en GA4; si no lo están, este desglose se omite.
 */
const EVENTS_CONTEXT_PLAN: Ga4Plan = {
  dataset: 'ga4_events',
  dimensions: ['date', 'eventName', 'pagePath', 'customEvent:channel', 'customEvent:location', 'customEvent:page'],
  metrics: [
    { column: 'event_count', candidates: ['eventCount'] },
    { column: 'total_users', candidates: ['totalUsers', 'activeUsers'] },
    { column: 'key_events', candidates: ['keyEvents', 'conversions'], ifMissing: '0.00000000' },
  ],
  optional: true,
  map: (row) => ({
    event_name: dim(row.dimensions.eventName),
    page_path: publicPath(row.dimensions.pagePath),
    source: NOT_SET,
    medium: NOT_SET,
    campaign_id: '-',
    campaign_name: NOT_SET,
    event_channel: dim(row.dimensions['customEvent:channel']),
    event_location: dim(row.dimensions['customEvent:location']),
    page_context: dim(row.dimensions['customEvent:page']),
    event_count: toInt(row.metrics.event_count),
    total_users: toInt(row.metrics.total_users),
    key_events: toDecimal(row.metrics.key_events),
  }),
}

export const GA4_EVENT_PLANS: readonly Ga4Plan[] = [EVENTS_ATTRIBUTION_PLAN, EVENTS_CONTEXT_PLAN]

/**
 * Construye el `DatasetFetcher` de GA4. El informe de totales se consulta una vez
 * por día y se reutiliza como control de coherencia de los demás datasets.
 */
export function createGa4Fetcher(client: Ga4Client, options: { logger?: Logger } = {}): DatasetFetcher {
  const totalsCache = new Map<string, Ga4Row[]>()

  async function resolveMetrics(plan: Ga4Plan): Promise<{ names: string[]; notes: string[] }> {
    const available = await client.metadata()
    const names: string[] = []
    const notes: string[] = []
    for (const metric of plan.metrics) {
      const found = metric.candidates.find((candidate) => available.metrics.includes(candidate))
      if (found) {
        names.push(found)
        if (found !== metric.candidates[0]) notes.push(`${metric.column}: se usa ${found}`)
        continue
      }
      if (metric.ifMissing != null) {
        notes.push(`${metric.column}: no disponible, se escribe ${metric.ifMissing}`)
        continue
      }
      throw new MarketingError(
        'SCHEMA_MISMATCH',
        `GA4 no ofrece ninguna de estas métricas para ${plan.dataset}: ${metric.candidates.join(', ')}`,
        { details: { dataset: plan.dataset, column: metric.column } },
      )
    }
    return { names, notes }
  }

  async function runPlan(plan: Ga4Plan, day: string): Promise<FetchedDataset> {
    const compatibility = await client.checkCompatibility({
      dimensions: plan.dimensions,
      metrics: plan.metrics.flatMap((metric) => metric.candidates.slice(0, 1)),
    })

    if (plan.optional && (compatibility.missingDimensions.length > 0 || compatibility.missingMetrics.length > 0)) {
      const missing = [...compatibility.missingDimensions, ...compatibility.missingMetrics].join(', ')
      options.logger?.warn('desglose opcional omitido', { dataset: plan.dataset, missing })
      return { rows: [], notes: [`desglose omitido: faltan ${missing}`], limited: true }
    }

    if (!compatibility.ok) {
      throw new MarketingError('SCHEMA_MISMATCH', `dimensiones o métricas no disponibles en GA4`, {
        details: {
          dataset: plan.dataset,
          missingDimensions: compatibility.missingDimensions.join(',') || null,
          missingMetrics: compatibility.missingMetrics.join(',') || null,
        },
      })
    }

    const { names, notes } = await resolveMetrics(plan)
    const report = await client.runReport({
      dimensions: plan.dimensions,
      metrics: names,
      from: day,
      to: day,
    })

    // Las métricas no disponibles se rellenan con su valor por defecto.
    const missingMetrics = plan.metrics.filter((metric) => metric.ifMissing != null && !names.includes(metric.candidates[0]))
    const rows = report.rows.map((row) => {
      const mapped = plan.map(row)
      for (const metric of missingMetrics) mapped[metric.column] = metric.ifMissing
      return mapped
    })

    return {
      rows,
      limited: report.limited,
      notes: [...notes, ...report.notes],
    }
  }

  async function totalsRows(day: string): Promise<Ga4Row[]> {
    const cached = totalsCache.get(day)
    if (cached) return cached
    const result = await runPlan(GA4_PLANS[0], day)
    const rows = result.rows.map((row) => ({
      dimensions: { date: day },
      metrics: {
        views: String(row.views),
        key_events: String(row.key_events),
        sessions: String(row.sessions),
      },
    }))
    totalsCache.set(day, rows)
    return rows
  }

  return {
    async fetch(descriptor: DatasetDescriptor, day: string): Promise<FetchedDataset> {
      if (descriptor.dataset === 'ga4_events') {
        const attribution = await runPlan(EVENTS_ATTRIBUTION_PLAN, day)
        const context = await runPlan(EVENTS_CONTEXT_PLAN, day)
        const rows = [...attribution.rows, ...context.rows]
        return {
          rows,
          limited: attribution.limited || context.limited,
          notes: [...(attribution.notes ?? []), ...(context.notes ?? [])],
        }
      }

      const plan = GA4_PLANS.find((candidate) => candidate.dataset === descriptor.dataset)
      if (!plan) {
        throw new MarketingError('UNSUPPORTED_DATASET', `sin plan GA4 para ${descriptor.dataset}`, {
          details: { dataset: descriptor.dataset },
        })
      }

      const result = await runPlan(plan, day)

      // Control de coherencia con el informe de totales del mismo día.
      if (plan.dataset === 'ga4_pages' || plan.dataset === 'ga4_traffic') {
        const totals = await totalsRows(day)
        const metric = plan.dataset === 'ga4_pages' ? 'views' : 'sessions'
        const expected = sumEvents(
          totals.map((row) => ({ [metric]: row.metrics[metric] })),
          metric,
        )
        return { ...result, totals: { metric, expected } }
      }

      return result
    },
  }
}
