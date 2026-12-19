/**
 * Registro de datasets: relaciona cada `dataset` del contrato con su tabla, su
 * clave primaria y las métricas que se suman al deduplicar.
 *
 * Las claves primarias se copian literalmente del contrato `docs/Daniela_v2.sql`;
 * `tests/marketing/contract-types.test.ts` comprueba que siguen coincidiendo con
 * las que declara el SQL.
 */

import type { Database } from './types.generated'

export type DatasetName =
  | 'ga4_totals'
  | 'ga4_traffic'
  | 'ga4_landings'
  | 'ga4_pages'
  | 'ga4_events'
  | 'ads_campaigns'
  | 'ads_groups'
  | 'ads_keywords'
  | 'ads_terms'
  | 'ads_actions'

export type DataSource = 'ga4' | 'google_ads'

export type TableName = keyof Database['public']['Tables']

export type DatasetDescriptor = {
  dataset: DatasetName
  table: TableName
  source: DataSource
  /** Columnas de la clave primaria, en el orden del contrato. */
  primaryKey: readonly string[]
  /** Métricas aditivas: se suman si la API repite la misma clave. */
  sumMetrics: readonly string[]
  /** Los datasets de Ads exigen `currency` en `mkt_runs`. */
  requiresCurrency: boolean
  /** Nº máximo de dimensiones por petición (límite de GA4: 9, incluida `date`). */
  maxDimensions: number
  /**
   * Dimensión por la que agrupar el resumen del CLI (`--summary`). Permite ver,
   * por ejemplo, los eventos por nombre sin abrir la base de datos.
   */
  summaryDimension?: string
}

export const DATASETS: Record<DatasetName, DatasetDescriptor> = {
  ga4_totals: {
    dataset: 'ga4_totals',
    table: 'mkt_ga4_totals',
    source: 'ga4',
    primaryKey: ['run_id'],
    sumMetrics: ['sessions', 'active_users', 'new_users', 'engaged_sessions', 'views', 'key_events'],
    requiresCurrency: false,
    maxDimensions: 9,
  },
  ga4_traffic: {
    dataset: 'ga4_traffic',
    table: 'mkt_ga4_traffic',
    source: 'ga4',
    primaryKey: ['run_id', 'source', 'medium', 'channel_group', 'campaign_id', 'campaign_name'],
    sumMetrics: [
      'sessions',
      'engaged_sessions',
      'views',
      'key_events',
      'active_users',
      'new_users',
    ],
    requiresCurrency: false,
    maxDimensions: 9,
  },
  ga4_landings: {
    dataset: 'ga4_landings',
    table: 'mkt_ga4_landings',
    source: 'ga4',
    primaryKey: ['run_id', 'landing_path', 'channel_group', 'campaign_id'],
    sumMetrics: ['sessions', 'engaged_sessions', 'key_events'],
    requiresCurrency: false,
    maxDimensions: 9,
  },
  ga4_pages: {
    dataset: 'ga4_pages',
    table: 'mkt_ga4_pages',
    source: 'ga4',
    primaryKey: ['run_id', 'page_path'],
    sumMetrics: ['views', 'active_users'],
    requiresCurrency: false,
    maxDimensions: 9,
  },
  ga4_events: {
    dataset: 'ga4_events',
    table: 'mkt_ga4_events',
    source: 'ga4',
    primaryKey: [
      'run_id',
      'event_name',
      'page_path',
      'source',
      'medium',
      'campaign_id',
      'campaign_name',
      'event_channel',
      'event_location',
      'page_context',
      // v2.2: el formulario entra en la clave para que dos filas iguales salvo
      // `form_name` (contacto vs llamada gratuita) puedan coexistir.
      'form_name',
    ],
    sumMetrics: ['event_count', 'total_users', 'key_events'],
    requiresCurrency: false,
    maxDimensions: 9,
    summaryDimension: 'event_name',
  },
  ads_campaigns: {
    dataset: 'ads_campaigns',
    table: 'mkt_ads_campaigns',
    source: 'google_ads',
    primaryKey: ['run_id', 'campaign_id'],
    sumMetrics: ['impressions', 'clicks', 'cost_micros', 'conversions', 'all_conversions', 'conversion_value'],
    requiresCurrency: true,
    maxDimensions: 0,
  },
  ads_groups: {
    dataset: 'ads_groups',
    table: 'mkt_ads_groups',
    source: 'google_ads',
    primaryKey: ['run_id', 'campaign_id', 'ad_group_id'],
    sumMetrics: ['impressions', 'clicks', 'cost_micros', 'conversions', 'all_conversions', 'conversion_value'],
    requiresCurrency: true,
    maxDimensions: 0,
  },
  ads_keywords: {
    dataset: 'ads_keywords',
    table: 'mkt_ads_keywords',
    source: 'google_ads',
    primaryKey: ['run_id', 'campaign_id', 'ad_group_id', 'criterion_id'],
    sumMetrics: ['impressions', 'clicks', 'cost_micros', 'conversions', 'all_conversions'],
    requiresCurrency: true,
    maxDimensions: 0,
  },
  ads_terms: {
    dataset: 'ads_terms',
    table: 'mkt_ads_terms',
    source: 'google_ads',
    primaryKey: ['run_id', 'campaign_id', 'ad_group_id', 'term_category'],
    sumMetrics: ['impressions', 'clicks', 'cost_micros', 'conversions', 'all_conversions'],
    requiresCurrency: true,
    maxDimensions: 0,
  },
  ads_actions: {
    dataset: 'ads_actions',
    table: 'mkt_ads_actions',
    source: 'google_ads',
    primaryKey: ['run_id', 'campaign_id', 'action_resource'],
    sumMetrics: ['conversions', 'all_conversions', 'conversion_value', 'all_conversion_value'],
    requiresCurrency: true,
    maxDimensions: 0,
  },
}

export const DATASET_NAMES = Object.keys(DATASETS) as DatasetName[]

export function datasetsForSource(source: DataSource): DatasetDescriptor[] {
  return DATASET_NAMES.map((name) => DATASETS[name]).filter((entry) => entry.source === source)
}

export function isDatasetName(value: string): value is DatasetName {
  return Object.prototype.hasOwnProperty.call(DATASETS, value)
}

/**
 * Normaliza el selector `--source` a la lista de datasets.
 * Acepta `ga4`/`analytics`, `google_ads`/`ads`/`adwords`, `all` y el nombre de un
 * dataset concreto (`ga4_events`, `ads_terms`…).
 */
export function resolveDatasets(source: string): DatasetDescriptor[] {
  const descriptors = resolveDatasetsOrNull(source)
  if (!descriptors) {
    throw new Error(
      `--source no reconocido: ${source} (usa ga4, google_ads, ads, all o el nombre de un dataset)`,
    )
  }
  return descriptors
}

/** Igual que `resolveDatasets` pero devuelve `null` en vez de lanzar. */
export function resolveDatasetsOrNull(source: string): DatasetDescriptor[] | null {
  const normalized = source.trim().toLowerCase()
  if (normalized === '') return null
  if (normalized === 'all' || normalized === 'todos') return DATASET_NAMES.map((name) => DATASETS[name])
  if (normalized === 'ga4' || normalized === 'analytics') return datasetsForSource('ga4')
  if (normalized === 'google_ads' || normalized === 'googleads' || normalized === 'ads' || normalized === 'adwords') {
    return datasetsForSource('google_ads')
  }
  if (isDatasetName(normalized)) return [DATASETS[normalized]]
  return null
}

/**
 * Traduce un selector de `--source` (incluidos los alias y los nombres de
 * dataset) al origen que consume `capabilitiesFor`: `ga4`, `google_ads` o `all`.
 */
export function resolveSourceSelection(source: string): 'ga4' | 'google_ads' | 'all' {
  const descriptors = resolveDatasets(source)
  const sources = new Set(descriptors.map((descriptor) => descriptor.source))
  if (sources.size > 1) return 'all'
  return sources.has('google_ads') ? 'google_ads' : 'ga4'
}

/** Etiqueta legible del selector, para mensajes de ayuda y de error. */
export const SOURCE_SELECTOR_HELP = 'ga4 | google_ads | ads | all | <dataset>'
