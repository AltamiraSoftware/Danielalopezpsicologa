/**
 * Composición del entorno de ejecución: entorno → clientes → `DatasetFetcher`.
 *
 * Se usa desde el CLI y desde el endpoint de cron. La validación de variables es
 * diferida: solo se piden las capacidades que el origen necesita, y en
 * `--dry-run` no se exige Supabase (no hay nada que escribir).
 */

import { DEFAULT_TZ } from './dates'
import { createSupabaseDb, type MarketingDb } from './db'
import type { DataSource, DatasetName } from './datasets'
import { describeMarketingEnv, getMarketingEnv, type Capability, type EnvSource, type MarketingEnv } from './env'
import { MarketingError } from './errors'
import { createAdsClient, createAdsFetcher } from './google/ads'
import { ADS_SCOPE, authorizedFetch, createServiceAccountTokens, GA4_SCOPE, type FetchLike, type TokenProvider } from './google/auth'
import { createGa4Client, createGa4Fetcher } from './google/ga4'
import { createLogger, type Logger } from './logger'
import type { RetryOptions } from './retry'
import { createMarketingClient } from './supabase'
import { summarizeDataset, type DatasetSummary } from './summary'
import type { DatasetFetcher } from './sync'

export type SourceSelection = DataSource | 'all'

export type Runtime = {
  env: MarketingEnv
  /** `null` cuando se ejecuta en simulación. */
  db: MarketingDb | null
  logger: Logger
  timeZone: string
  dryRun: boolean
  fetcherFor: (source: DataSource) => DatasetFetcher
  accountIdFor: (source: DataSource) => string
  /** Resumen agregado de las filas de un dataset (para `--summary`). */
  summaryOf: (dataset: DatasetName, rows: readonly Record<string, unknown>[]) => DatasetSummary
  describe: () => ReturnType<typeof describeMarketingEnv>
}

export type RuntimeOptions = {
  source: SourceSelection
  dryRun?: boolean
  timeZone?: string
  logger?: Logger
  /** `fetch` alternativo (tests). */
  fetchImpl?: FetchLike
  retry?: RetryOptions
  source_env?: EnvSource
  /** Cliente de base de datos ya construido (tests). */
  db?: MarketingDb | null
}

export function capabilitiesFor(source: SourceSelection, dryRun: boolean): Capability[] {
  const capabilities: Capability[] = []
  if (!dryRun) capabilities.push('supabase')
  if (source === 'ga4' || source === 'all') capabilities.push('ga4')
  if (source === 'google_ads' || source === 'all') capabilities.push('ads')
  return capabilities
}

export async function createRuntime(options: RuntimeOptions): Promise<Runtime> {
  const dryRun = options.dryRun ?? false
  const logger = options.logger ?? createLogger({ verbose: true })
  const env = getMarketingEnv({ need: capabilitiesFor(options.source, dryRun), source: options.source_env })
  const timeZone = options.timeZone ?? env.timeZone ?? DEFAULT_TZ
  const fetchImpl = options.fetchImpl ?? fetch

  const tokens = new Map<string, TokenProvider>()
  const tokenFor = (scopes: readonly string[]) => {
    const key = scopes.join(' ')
    const existing = tokens.get(key)
    if (existing) return existing
    if (!env.googleClientEmail || !env.googlePrivateKey) {
      throw new MarketingError('CONFIG_MISSING', 'faltan credenciales de la cuenta de servicio de Google')
    }
    const provider = createServiceAccountTokens({
      clientEmail: env.googleClientEmail,
      privateKey: env.googlePrivateKey,
      scopes,
    })
    tokens.set(key, provider)
    return provider
  }

  const fetchers = new Map<DataSource, DatasetFetcher>()

  const fetcherFor = (source: DataSource): DatasetFetcher => {
    const existing = fetchers.get(source)
    if (existing) return existing

    if (source === 'ga4') {
      if (!env.ga4PropertyId) {
        throw new MarketingError('CONFIG_MISSING', 'falta GA4_PROPERTY_ID')
      }
      const client = createGa4Client({
        propertyId: env.ga4PropertyId,
        fetch: authorizedFetch(tokenFor([GA4_SCOPE]), fetchImpl),
        retry: options.retry,
        logger,
      })
      const fetcher = createGa4Fetcher(client, { logger })
      fetchers.set(source, fetcher)
      return fetcher
    }

    if (!env.adsCustomerId) {
      throw new MarketingError('CONFIG_MISSING', 'falta GOOGLE_ADS_CUSTOMER_ID')
    }
    const client = createAdsClient({
      customerId: env.adsCustomerId,
      loginCustomerId: env.adsLoginCustomerId,
      fetch: authorizedFetch(tokenFor([ADS_SCOPE]), fetchImpl),
      retry: options.retry,
      logger,
    })
    const fetcher = createAdsFetcher(client)
    fetchers.set(source, fetcher)
    return fetcher
  }

  const accountIdFor = (source: DataSource): string => {
    if (source === 'ga4') {
      if (!env.ga4PropertyId) throw new MarketingError('CONFIG_MISSING', 'falta GA4_PROPERTY_ID')
      return env.ga4PropertyId
    }
    if (!env.adsCustomerId) throw new MarketingError('CONFIG_MISSING', 'falta GOOGLE_ADS_CUSTOMER_ID')
    return env.adsCustomerId
  }

  const db =
    options.db !== undefined
      ? options.db
      : dryRun
        ? null
        : createSupabaseDb(createMarketingClient({ env }))

  return {
    env,
    db,
    logger,
    timeZone,
    dryRun,
    fetcherFor,
    accountIdFor,
    summaryOf: (dataset, rows) => summarizeDataset(dataset, rows),
    describe: () => describeMarketingEnv(options.source_env ?? process.env),
  }
}
