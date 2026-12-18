/**
 * Cliente de Google Ads API (GAQL) — solo lectura.
 *
 * - `search` pagina con `nextPageToken` hasta agotar el resultado. El tamaño de
 *   página es fijo (10.000 filas) desde la v19: `pageSize` está obsoleto y
 *   enviarlo devuelve `RequestError.PAGE_SIZE_NOT_SUPPORTED`.
 * - Cabecera exigida: `login-customer-id` cuando se consulta a través de una
 *   cuenta gestora (MCC). El token de desarrollador quedó obsoleto el 9 de
 *   septiembre de 2026: el nivel de acceso lo determina el proyecto de Google
 *   Cloud que firma las credenciales, así que ya no se envía.
 * - Los términos de búsqueda se clasifican en memoria y **nunca se guardan ni se
 *   registran**: solo la categoría agregada llega a `mkt_ads_terms`.
 * - Reintentos con backoff + jitter ante 429 / 5xx.
 */

import type { DatasetDescriptor, DatasetName } from '../datasets'
import { MarketingError } from '../errors'
import type { Logger } from '../logger'
import { addMetric, dim, idText, integerText, numeric8 } from '../normalize'
import { isRetryableHttpStatus, withRetry, type RetryOptions } from '../retry'
import type { DatasetFetcher, FetchedDataset } from '../sync'
import { classifySearchTerm, TERM_CATEGORIES } from '../terms'
import type { FetchLike } from './auth'

/** Versión mayor vigente de la API (`v26`, publicación de octubre de 2026). */
export const ADS_API_VERSION = 'v26'
export const ADS_API_BASE_URL = 'https://googleads.googleapis.com'
/** Tamaño de página fijo de la API: no se puede configurar desde la v19. */
export const ADS_FIXED_PAGE_SIZE = 10_000

export type AdsRow = Record<string, unknown>

export type AdsClient = {
  customerId: string
  /** Divisa y zona horaria de la cuenta (`customer.currency_code`, `customer.time_zone`). */
  customer: () => Promise<{ currency: string; timeZone: string | null }>
  search: (query: string) => Promise<AdsRow[]>
}

export type AdsClientOptions = {
  customerId: string
  /** Cuenta gestora (MCC) desde la que se consulta, si aplica. */
  loginCustomerId?: string | null
  /** `fetch` ya autorizado (ver `authorizedFetch`). */
  fetch: FetchLike
  baseUrl?: string
  apiVersion?: string
  maxPages?: number
  retry?: RetryOptions
  logger?: Logger
}

type AdsSearchResponse = {
  results?: AdsRow[]
  nextPageToken?: string
  totalResultsCount?: string | number
  error?: {
    code?: number
    message?: string
    status?: string
    details?: Array<{ errors?: Array<{ message?: string; errorCode?: Record<string, string> }> }>
  }
}

/** Mensaje limpio de un error de Google Ads: nunca incluye la consulta ni tokens. */
function adsErrorMessage(payload: AdsSearchResponse | null, fallback: string): string {
  const detail = payload?.error?.details?.[0]?.errors?.[0]
  if (detail?.message) return detail.message
  if (payload?.error?.message) return payload.error.message
  return fallback
}

export function createAdsClient(options: AdsClientOptions): AdsClient {
  const baseUrl = options.baseUrl ?? ADS_API_BASE_URL
  const apiVersion = options.apiVersion ?? ADS_API_VERSION
  const maxPages = options.maxPages ?? 50
  const customerId = options.customerId.replace(/-/g, '')

  if (!/^\d+$/.test(customerId)) {
    throw new MarketingError('CONFIG_INVALID', 'GOOGLE_ADS_CUSTOMER_ID debe ser numérico (sin guiones)')
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (options.loginCustomerId) {
    headers['login-customer-id'] = options.loginCustomerId.replace(/-/g, '')
  }

  async function searchPage(query: string, pageToken?: string): Promise<AdsSearchResponse> {
    return withRetry(
      async () => {
        const response = await options.fetch(
          `${baseUrl}/${apiVersion}/customers/${customerId}/googleAds:search`,
          {
            method: 'POST',
            headers,
            // Sin `pageSize`: la API usa páginas fijas de 10.000 filas y enviarlo
            // devuelve `PAGE_SIZE_NOT_SUPPORTED`. La paginación va por token.
            body: JSON.stringify({
              query,
              ...(pageToken ? { pageToken } : {}),
            }),
          },
        )

        const text = await response.text()
        let payload: AdsSearchResponse | null = null
        try {
          payload = text ? (JSON.parse(text) as AdsSearchResponse) : null
        } catch {
          payload = null
        }

        if (!response.ok) {
          throw new MarketingError(
            response.status === 429 ? 'API_LIMIT' : 'API_ERROR',
            `Google Ads ${response.status}: ${adsErrorMessage(payload, text.slice(0, 200))}`,
            {
              retryable: isRetryableHttpStatus(response.status),
              details: { status: response.status },
            },
          )
        }

        if (payload?.error) {
          throw new MarketingError('API_ERROR', `Google Ads: ${adsErrorMessage(payload, 'error desconocido')}`, {
            details: { status: response.status },
          })
        }

        return payload ?? {}
      },
      options.retry,
    )
  }

  async function search(query: string): Promise<AdsRow[]> {
    const rows: AdsRow[] = []
    let pageToken: string | undefined
    for (let page = 0; page < maxPages; page += 1) {
      const payload = await searchPage(query, pageToken)
      rows.push(...(payload.results ?? []))
      pageToken = payload.nextPageToken
      if (!pageToken) return rows
      if (page === maxPages - 1) {
        throw new MarketingError('API_LIMIT', `paginación incompleta tras ${maxPages} páginas`, {
          details: { pages: maxPages, rows: rows.length },
        })
      }
    }
    return rows
  }

  let customerCache: { currency: string; timeZone: string | null } | null = null

  async function customer(): Promise<{ currency: string; timeZone: string | null }> {
    if (customerCache) return customerCache
    const rows = await search('SELECT customer.currency_code, customer.time_zone FROM customer LIMIT 1')
    const record = (rows[0]?.customer ?? {}) as { currencyCode?: string; timeZone?: string }
    const currency = String(record.currencyCode ?? '').toUpperCase()
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new MarketingError('SCHEMA_MISMATCH', 'la cuenta de Google Ads no devolvió una divisa ISO-4217', {
        details: { currency: currency || null },
      })
    }
    customerCache = { currency, timeZone: record.timeZone ? String(record.timeZone) : null }
    return customerCache
  }

  return { customerId, customer, search }
}

// ---------------------------------------------------------------------------
// Consultas GAQL por dataset
// ---------------------------------------------------------------------------

const MICROS = 'metrics.cost_micros'
const BASE_METRICS = [
  'metrics.impressions',
  'metrics.clicks',
  MICROS,
  'metrics.conversions',
  'metrics.all_conversions',
]

export function adsCampaignsQuery(day: string): string {
  return `
    SELECT
      segments.date,
      campaign.id,
      campaign.name,
      campaign.advertising_channel_type,
      campaign.status,
      ${BASE_METRICS.join(', ')},
      metrics.conversions_value
    FROM campaign
    WHERE segments.date = '${day}' AND metrics.impressions > 0
  `
}

export function adsGroupsQuery(day: string): string {
  return `
    SELECT
      segments.date,
      campaign.id,
      ad_group.id,
      ad_group.name,
      ad_group.status,
      ${BASE_METRICS.join(', ')},
      metrics.conversions_value
    FROM ad_group
    WHERE segments.date = '${day}' AND metrics.impressions > 0
  `
}

export function adsKeywordsQuery(day: string): string {
  return `
    SELECT
      segments.date,
      campaign.id,
      ad_group.id,
      ad_group_criterion.criterion_id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ${BASE_METRICS.join(', ')}
    FROM keyword_view
    WHERE segments.date = '${day}' AND metrics.impressions > 0
  `
}

export function adsTermsQuery(day: string): string {
  return `
    SELECT
      segments.date,
      campaign.id,
      ad_group.id,
      search_term_view.search_term,
      ${BASE_METRICS.join(', ')}
    FROM search_term_view
    WHERE segments.date = '${day}' AND metrics.impressions > 0
  `
}

/** Sin coste ni clics: `mkt_ads_actions` mide conversiones por acción. */
export function adsActionsQuery(day: string): string {
  return `
    SELECT
      segments.date,
      campaign.id,
      segments.conversion_action,
      segments.conversion_action_name,
      segments.conversion_action_category,
      metrics.conversions,
      metrics.all_conversions,
      metrics.conversions_value,
      metrics.all_conversions_value
    FROM campaign
    WHERE segments.date = '${day}'
  `
}

// ---------------------------------------------------------------------------
// Acceso a campos anidados
// ---------------------------------------------------------------------------

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

const metric = (row: AdsRow, key: string): unknown => record(record(row.metrics))[key]

const enumText = (value: unknown): string => dim(value).replace(/^UNSPECIFIED$|^UNKNOWN$/i, 'unknown')

export type MappedAdsRow = Record<string, unknown>

function mapCampaign(row: AdsRow): MappedAdsRow {
  const campaign = record(row.campaign)
  return {
    campaign_id: idText(campaign.id),
    campaign_name: dim(campaign.name),
    campaign_type: enumText(campaign.advertisingChannelType),
    observed_status: enumText(campaign.status),
    impressions: integerText(metric(row, 'impressions')),
    clicks: integerText(metric(row, 'clicks')),
    cost_micros: integerText(metric(row, 'costMicros')),
    conversions: numeric8(metric(row, 'conversions')),
    all_conversions: numeric8(metric(row, 'allConversions')),
    conversion_value: numeric8(metric(row, 'conversionsValue')),
  }
}

function mapGroup(row: AdsRow): MappedAdsRow {
  const campaign = record(row.campaign)
  const adGroup = record(row.adGroup)
  return {
    campaign_id: idText(campaign.id),
    ad_group_id: idText(adGroup.id),
    ad_group_name: dim(adGroup.name),
    observed_status: enumText(adGroup.status),
    impressions: integerText(metric(row, 'impressions')),
    clicks: integerText(metric(row, 'clicks')),
    cost_micros: integerText(metric(row, 'costMicros')),
    conversions: numeric8(metric(row, 'conversions')),
    all_conversions: numeric8(metric(row, 'allConversions')),
    conversion_value: numeric8(metric(row, 'conversionsValue')),
  }
}

function mapKeyword(row: AdsRow): MappedAdsRow {
  const campaign = record(row.campaign)
  const adGroup = record(row.adGroup)
  const criterion = record(row.adGroupCriterion)
  const keyword = record(criterion.keyword)
  return {
    campaign_id: idText(campaign.id),
    ad_group_id: idText(adGroup.id),
    criterion_id: idText(criterion.criterionId),
    keyword_text: dim(keyword.text),
    match_type: enumText(keyword.matchType),
    impressions: integerText(metric(row, 'impressions')),
    clicks: integerText(metric(row, 'clicks')),
    cost_micros: integerText(metric(row, 'costMicros')),
    conversions: numeric8(metric(row, 'conversions')),
    all_conversions: numeric8(metric(row, 'allConversions')),
  }
}

function mapAction(row: AdsRow): MappedAdsRow | null {
  const campaign = record(row.campaign)
  const segment = record(row.segments)
  const resource = String(segment.conversionAction ?? '')
  if (resource.length === 0) return null
  return {
    campaign_id: idText(campaign.id),
    action_resource: idText(resource),
    action_name: dim(segment.conversionActionName),
    action_category: enumText(segment.conversionActionCategory),
    conversions: numeric8(metric(row, 'conversions')),
    all_conversions: numeric8(metric(row, 'allConversions')),
    conversion_value: numeric8(metric(row, 'conversionsValue')),
    all_conversion_value: numeric8(metric(row, 'allConversionsValue')),
  }
}

/**
 * Agrega los términos de búsqueda por (campaña, grupo, categoría).
 * El término literal se descarta en cuanto se clasifica.
 *
 * Las sumas conservan el tipo de cada columna: los contadores del contrato son
 * `bigint` y se suman con `BigInt` (nunca pasan por coma flotante), así que
 * `cost_micros` mantiene el valor entero original.
 */
export function aggregateTerms(rows: readonly AdsRow[]): MappedAdsRow[] {
  const buckets = new Map<string, MappedAdsRow>()
  for (const row of rows) {
    const campaignId = idText(record(row.campaign).id)
    const adGroupId = idText(record(row.adGroup).id)
    const term = String(record(row.searchTermView).searchTerm ?? '')
    const category = classifySearchTerm(term)
    const key = `${campaignId}\u0001${adGroupId}\u0001${category}`
    const current =
      buckets.get(key) ??
      ({
        campaign_id: campaignId,
        ad_group_id: adGroupId,
        term_category: category,
        impressions: '0',
        clicks: '0',
        cost_micros: '0',
        conversions: numeric8('0'),
        all_conversions: numeric8('0'),
      } as MappedAdsRow)

    current.impressions = addMetric(String(current.impressions), integerText(metric(row, 'impressions')))
    current.clicks = addMetric(String(current.clicks), integerText(metric(row, 'clicks')))
    current.cost_micros = addMetric(String(current.cost_micros), integerText(metric(row, 'costMicros')))
    current.conversions = addMetric(String(current.conversions), numeric8(metric(row, 'conversions')))
    current.all_conversions = addMetric(String(current.all_conversions), numeric8(metric(row, 'allConversions')))
    buckets.set(key, current)
  }
  return Array.from(buckets.values())
}

export const ADS_MAPPERS: Record<
  Extract<DatasetName, `ads_${string}`>,
  (rows: readonly AdsRow[]) => MappedAdsRow[]
> = {
  ads_campaigns: (rows) => rows.map(mapCampaign),
  ads_groups: (rows) => rows.map(mapGroup),
  ads_keywords: (rows) => rows.map(mapKeyword),
  ads_terms: (rows) => aggregateTerms(rows),
  ads_actions: (rows) => rows.map(mapAction).filter((row): row is MappedAdsRow => row !== null),
}

export const ADS_QUERIES: Record<Extract<DatasetName, `ads_${string}`>, (day: string) => string> = {
  ads_campaigns: adsCampaignsQuery,
  ads_groups: adsGroupsQuery,
  ads_keywords: adsKeywordsQuery,
  ads_terms: adsTermsQuery,
  ads_actions: adsActionsQuery,
}

/** `DatasetFetcher` de Google Ads: divisa y zona horaria primero, datos después. */
export function createAdsFetcher(client: AdsClient): DatasetFetcher {
  return {
    async preflight(descriptor: DatasetDescriptor) {
      if (!descriptor.requiresCurrency) return {}
      const customer = await client.customer()
      return {
        currency: customer.currency,
        timeZone: customer.timeZone,
        notes: [`cuenta de Ads: divisa ${customer.currency}${customer.timeZone ? `, zona ${customer.timeZone}` : ''}`],
      }
    },

    async fetch(descriptor: DatasetDescriptor, day: string): Promise<FetchedDataset> {
      const dataset = descriptor.dataset as Extract<DatasetName, `ads_${string}`>
      const query = ADS_QUERIES[dataset]
      const mapper = ADS_MAPPERS[dataset]
      if (!query || !mapper) {
        throw new MarketingError('UNSUPPORTED_DATASET', `sin consulta de Ads para ${descriptor.dataset}`, {
          details: { dataset: descriptor.dataset },
        })
      }

      const raw = await client.search(query(day))
      return { rows: mapper(raw) }
    },
  }
}

export { TERM_CATEGORIES }
