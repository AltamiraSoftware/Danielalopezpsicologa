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
 * Límite respetado: máximo 9 dimensiones por informe, `date` incluida. El
 * informe de eventos es único (ver `eventsPlan`): nunca se concatenan dos
 * informes, para no contar dos veces el mismo evento.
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
  //
  // `form_submit` es el nombre REAL del evento en GA4: GTM escucha
  // `lead_form_success` / `free_call_form_success` en el dataLayer y envía a GA4
  // un único `form_submit` con `form_name = {{Event}}` (docs/gtm-form-submit.md).
  // Sin esta entrada, todos los envíos de formulario se quedaban fuera de
  // `mkt_ga4_events` y la conciliación con GA4 daba cero.
  'form_submit',
  // Alias del dataLayer: solo aparecen en GA4 si GTM deja de renombrarlos. Se
  // importan como diagnóstico, pero NO se suman junto con `form_submit`
  // (la deduplicación está en lib/marketing/conversions.ts).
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
const METRIC_TOTAL_USERS: MetricSpec = {
  column: 'total_users',
  candidates: ['totalUsers', 'activeUsers'],
  ifMissing: '0',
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
    // `landingPage` es la ruta sin cadena de consulta; se usa en lugar de
    // `landingPagePlusQueryString` para no recuperar parámetros de URL.
    dimensions: ['date', 'landingPage', 'sessionDefaultChannelGroup', 'sessionCampaignId'],
    metrics: [
      { column: 'sessions', candidates: ['sessions'] },
      { column: 'engaged_sessions', candidates: ['engagedSessions'] },
      METRIC_KEY_EVENTS,
    ],
    map: (row) => ({
      landing_path: publicPath(row.dimensions.landingPage),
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

/**
 * Informe ÚNICO de eventos (una sola consulta por día).
 *
 * Antes había dos informes —atribución y contexto— cuyas filas se concatenaban:
 * el mismo clic aparecía en los dos y sumarlos contaba el doble. Ahora se pide
 * un solo informe con las dimensiones disponibles, de modo que diez clics
 * reales siguen siendo diez, haya o no desglose de contexto.
 *
 * - `date` NO se pide como dimensión: el informe cubre un solo día
 *   (`from = to`, el del run) y el día ya viene dado por el intervalo.
 * - Las dimensiones de contexto (`customEvent:*`) solo existen si el propietario
 *   las ha registrado en GA4. Se usan las que haya (por orden de prioridad) y el
 *   resto de columnas se rellena con `(not set)`: así los periodos históricos,
 *   sin dimensiones personalizadas, siguen importándose.
 * - El límite de GA4 es de 9 dimensiones por informe (`date` incluida): con las
 *   6 base solo caben 3 de contexto, justo las 3 previstas.
 */
export const EVENT_BASE_DIMENSIONS = [
  'eventName',
  'pagePath',
  'sessionSource',
  'sessionMedium',
  'sessionCampaignId',
  'sessionCampaignName',
] as const

/** Dimensiones personalizadas de contexto, en orden de prioridad. */
export const EVENT_CONTEXT_DIMENSIONS = [
  { dimension: 'customEvent:channel', column: 'event_channel' },
  { dimension: 'customEvent:location', column: 'event_location' },
] as const

/**
 * Dimensión de GA4 que distingue el formulario de contacto del de llamada
 * gratuita (`lead_form_success` / `free_call_form_success`). Es opcional: sin
 * ella los envíos se guardan como no atribuidos y no se reasigna el histórico.
 */
export const EVENT_FORM_NAME_DIMENSION = 'customEvent:form_name'

/**
 * Dimensión que separa el formulario de contacto del de llamada gratuita.
 * Va la primera en prioridad: sin ella los envíos no se pueden clasificar.
 */
export const EVENT_FORM_DIMENSION = {
  dimension: EVENT_FORM_NAME_DIMENSION,
  column: 'form_name',
} as const

/**
 * `customEvent:page_context` se retiró del informe de eventos (v2.2): ningún
 * componente ni tag la enviaba, así que llegaba siempre como `(not set)`. Su
 * hueco en el límite de 9 dimensiones lo ocupa `form_name`. La columna sigue en
 * el contrato para no romper el histórico y se escribe como `(not set)`.
 */
export const RETIRED_CONTEXT_DIMENSION = 'customEvent:page_context'

/** Filtro común: la misma lista de eventos permitidos en cualquier informe. */
export const EVENTS_FILTER = {
  filter: {
    fieldName: 'eventName',
    inListFilter: { values: ALLOWED_EVENTS, caseSensitive: true },
  },
}

/** Dimensiones de contexto que el propietario aún no ha registrado en GA4. */
export function missingContextDimensions(availableDimensions: readonly string[]): string[] {
  return EVENT_CONTEXT_DIMENSIONS.filter((entry) => !availableDimensions.includes(entry.dimension)).map(
    (entry) => entry.dimension,
  )
}

/** Plan del informe único de eventos, ajustado a las dimensiones disponibles. */
export function eventsPlan(availableDimensions: readonly string[]): Ga4Plan {
  // Orden de preferencia: `form_name` (clasifica el envío) y luego el contexto
  // que sí se envía desde el frontend. Nunca más de las que caben en 9.
  const candidates = [EVENT_FORM_DIMENSION, ...EVENT_CONTEXT_DIMENSIONS]
  const usable = candidates
    .filter((entry) => availableDimensions.includes(entry.dimension))
    .slice(0, GA4_MAX_DIMENSIONS - EVENT_BASE_DIMENSIONS.length)
  return {
    dataset: 'ga4_events',
    dimensions: [...EVENT_BASE_DIMENSIONS, ...usable.map((entry) => entry.dimension)],
    metrics: [
      { column: 'event_count', candidates: ['eventCount'] },
      // `total_users` es opcional: en periodos sin esa métrica se escribe 0.
      METRIC_TOTAL_USERS,
      METRIC_KEY_EVENTS,
    ],
    dimensionFilter: EVENTS_FILTER,
    map: (row) => {
      const mapped: Record<string, unknown> = {
        event_name: dim(row.dimensions.eventName),
        page_path: publicPath(row.dimensions.pagePath),
        source: dim(row.dimensions.sessionSource),
        medium: dim(row.dimensions.sessionMedium),
        campaign_id: idText(row.dimensions.sessionCampaignId),
        campaign_name: dim(row.dimensions.sessionCampaignName),
        event_channel: NOT_SET,
        event_location: NOT_SET,
        // Retirada de GA4 en v2.2; la columna se conserva por compatibilidad.
        page_context: NOT_SET,
        // `(not set)` = envío sin atribuir: se cuenta en `unattributedForms`.
        form_name: NOT_SET,
        event_count: toInt(row.metrics.event_count),
        total_users: toInt(row.metrics.total_users),
        key_events: toDecimal(row.metrics.key_events),
      }
      for (const entry of usable) mapped[entry.column] = dim(row.dimensions[entry.dimension])
      return mapped
    },
  }
}

/**
 * Construye el `DatasetFetcher` de GA4. El informe de totales se consulta una vez
 * por día y se reutiliza como control de coherencia de los demás datasets.
 */
export function createGa4Fetcher(client: Ga4Client, options: { logger?: Logger } = {}): DatasetFetcher {
  const totalsCache = new Map<string, Ga4Row[]>()

  async function resolveMetrics(plan: Ga4Plan): Promise<{ names: Array<string | null>; notes: string[] }> {
    const available = await client.metadata()
    // Un nombre por métrica del plan, en el mismo orden: `null` cuando no está
    // disponible y el plan declara un valor por defecto. Así el índice de
    // `names` siempre corresponde a `plan.metrics`, aunque falte alguna.
    const names: Array<string | null> = []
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
        names.push(null)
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
    // Las dimensiones deben existir en la propiedad. En el informe de eventos el
    // plan ya se construye con las disponibles, así que aquí no debería faltar
    // ninguna; si falta (p. ej. una dimensión retirada), el mensaje lo dice.
    const available = await client.metadata()
    const missingDimensions = plan.dimensions.filter((name) => !available.dimensions.includes(name))
    if (missingDimensions.length > 0) {
      throw new MarketingError('SCHEMA_MISMATCH', `dimensiones no disponibles en GA4 para ${plan.dataset}`, {
        details: {
          dataset: plan.dataset,
          missingDimensions: missingDimensions.join(','),
        },
      })
    }

    const { names, notes } = await resolveMetrics(plan)
    const metricNames = names.filter((name): name is string => name != null)
    const report = await client.runReport({
      dimensions: plan.dimensions,
      metrics: metricNames,
      dimensionFilter: plan.dimensionFilter,
      from: day,
      to: day,
    })

    // Las métricas no disponibles se rellenan con su valor por defecto; el resto
    // se re-clava por nombre de columna del contrato (la API devuelve los
    // nombres de GA4, p. ej. `screenPageViews`, no `views`).
    const missingMetrics = plan.metrics.filter((_metric, index) => metricNames[index] == null)
    const rows = report.rows.map((row) => {
      const metrics: Record<string, string> = {}
      plan.metrics.forEach((metric, index) => {
        const name = metricNames[index]
        if (name != null) metrics[metric.column] = row.metrics[name] ?? ''
      })
      const mapped = plan.map({ dimensions: row.dimensions, metrics })
      for (const metric of missingMetrics) mapped[metric.column] = metric.ifMissing
      return mapped
    })

    return {
      rows,
      limited: report.limited,
      notes: [...notes, ...report.notes],
    }
  }

  /**
   * Eventos: un único informe por día con las dimensiones de contexto que estén
   * registradas. Nunca se concatenan dos informes, así que un clic cuenta una
   * sola vez.
   */
  async function runEventsPlan(day: string): Promise<FetchedDataset> {
    const available = await client.metadata()
    const plan = eventsPlan(available.dimensions)
    const result = await runPlan(plan, day)
    const missing = missingContextDimensions(available.dimensions)
    const notes = [...(result.notes ?? [])]
    notes.push(
      missing.length === 0
        ? `desglose de contexto completo (${plan.dimensions.length} dimensiones)`
        : `desglose de contexto incompleto: sin ${missing.join(', ')} (${plan.dimensions.length} dimensiones)`,
    )
    return { rows: result.rows, limited: result.limited, notes }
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
      if (descriptor.dataset === 'ga4_events') return runEventsPlan(day)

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
