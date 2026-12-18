/**
 * Orquestación de la importación histórica y de la sincronización diaria.
 *
 * El CLI `marketing:backfill` y el cron comparten este módulo: lo único que
 * cambia es el rango de días y el `DatasetFetcher` que se inyecta.
 */

import {
  DATASET_NAMES,
  isDatasetName,
  resolveDatasets,
  type DatasetDescriptor,
  type DatasetName,
} from './datasets'
import { MarketingError } from './errors'
import { addDays, eachDay, isValidIsoDate, resolveDayToken, todayIn, DEFAULT_TZ } from './dates'
import type { Logger } from './logger'
import type { Runtime } from './runtime'
import { syncDataset, type SyncResult, type SyncStatus } from './sync'

export const MAX_DAYS_PER_RUN = 1200
export const DEFAULT_CONCURRENCY = 3

export type BackfillArgs = {
  source: string
  from: string
  to: string
  datasets: DatasetName[]
  resume: boolean
  force: boolean
  dryRun: boolean
  strictTotals: boolean
  concurrency: number
  batchSize: number | null
  timeZone: string | null
  verbose: boolean
  help: boolean
}

export function formatUsage(): string {
  return [
    'Uso: npm run marketing:backfill -- [opciones]',
    '',
    'Opciones:',
    '  --source=ga4|google_ads|all   origen a importar (por defecto: ga4)',
    '  --from=YYYY-MM-DD|yesterday   primer día (inclusive)',
    '  --to=YYYY-MM-DD|yesterday     último día (inclusive; por defecto: yesterday)',
    '  --dataset=nombre              limita a un dataset (repetible)',
    '  --days=N                      atajo: últimos N días cerrados (equivale a --from/--to)',
    '  --resume                      omite los datasets ya publicados con éxito',
    '  --force                       repite aunque exista un run vigente',
    '  --dry-run                     lee las APIs y valida, sin escribir en la base de datos',
    '  --strict-totals               convierte una diferencia de totales en error',
    '  --concurrency=N               peticiones simultáneas (por defecto 3)',
    '  --batch-size=N                filas por upsert (por defecto 500)',
    '  --tz=Europe/Madrid            zona horaria de la cuenta',
    '  --verbose                     registra cada dataset',
    '  --help                        muestra esta ayuda',
    '',
    'Ejemplos:',
    '  npm run marketing:backfill -- --source=ga4 --from=2026-05-01 --to=yesterday --dry-run',
    '  npm run marketing:backfill -- --source=google_ads --from=2026-05-01 --to=yesterday',
    '  npm run marketing:backfill -- --source=all --days=3 --resume',
  ].join('\n')
}

function readNumber(raw: string, option: string): number {
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 1) {
    throw new MarketingError('CONFIG_INVALID', `${option} debe ser un número positivo`)
  }
  return Math.trunc(value)
}

/** Parser de argumentos de la CLI. Sin dependencias externas. */
export function parseBackfillArgs(argv: readonly string[], now: Date = new Date()): BackfillArgs {
  const args: BackfillArgs = {
    source: 'ga4',
    from: '',
    to: 'yesterday',
    datasets: [],
    resume: false,
    force: false,
    dryRun: false,
    strictTotals: false,
    concurrency: DEFAULT_CONCURRENCY,
    batchSize: null,
    timeZone: null,
    verbose: false,
    help: false,
  }
  let days: number | null = null
  const timeZone = () => args.timeZone ?? DEFAULT_TZ

  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index]
    if (!raw.startsWith('--')) continue
    const [flag, inline] = raw.slice(2).split('=', 2)
    const takesValue = ['source', 'from', 'to', 'dataset', 'days', 'concurrency', 'batch-size', 'tz', 'timezone'].includes(
      flag,
    )
    const value = inline ?? (takesValue ? argv[index + 1] : undefined)
    if (takesValue && inline == null) index += 1

    switch (flag) {
      case 'help':
        args.help = true
        break
      case 'source':
        args.source = (value ?? '').trim()
        break
      case 'from':
        args.from = (value ?? '').trim()
        break
      case 'to':
        args.to = (value ?? '').trim()
        break
      case 'dataset': {
        const name = (value ?? '').trim()
        if (!isDatasetName(name)) {
          throw new MarketingError('CONFIG_INVALID', `--dataset desconocido: ${name}`)
        }
        args.datasets.push(name)
        break
      }
      case 'days':
        days = readNumber(value ?? '', '--days')
        break
      case 'resume':
        args.resume = true
        break
      case 'force':
        args.force = true
        break
      case 'dry-run':
        args.dryRun = true
        break
      case 'strict-totals':
        args.strictTotals = true
        break
      case 'concurrency':
        args.concurrency = readNumber(value ?? '', '--concurrency')
        break
      case 'batch-size':
        args.batchSize = readNumber(value ?? '', '--batch-size')
        break
      case 'tz':
      case 'timezone':
        args.timeZone = (value ?? '').trim()
        break
      case 'verbose':
        args.verbose = true
        break
      default:
        throw new MarketingError('CONFIG_INVALID', `opción no reconocida: --${flag}`)
    }
  }

  if (days != null) {
    args.to = 'yesterday'
    args.from = addDays(resolveDayToken('yesterday', timeZone(), now), -(days - 1))
  }

  if (args.from === '' && !args.help) {
    throw new MarketingError('CONFIG_INVALID', 'falta --from (o --days=N)')
  }

  return args
}

export type DateRange = {
  days: string[]
  skippedFuture: string[]
}

/** Días del rango, sin días futuros (no hay datos que leer). */
export function resolveRange(options: {
  from: string
  to: string
  timeZone: string
  now?: Date
}): DateRange {
  const now = options.now ?? new Date()
  const from = resolveDayToken(options.from, options.timeZone, now)
  const to = resolveDayToken(options.to, options.timeZone, now)
  const today = todayIn(options.timeZone, now)

  if (!isValidIsoDate(from) || !isValidIsoDate(to)) {
    throw new MarketingError('CONFIG_INVALID', 'rango de fechas inválido: se espera YYYY-MM-DD')
  }

  const all = eachDay(from, to)
  if (all.length === 0) {
    throw new MarketingError('CONFIG_INVALID', `rango vacío: --from (${from}) es posterior a --to (${to})`)
  }
  if (all.length > MAX_DAYS_PER_RUN) {
    throw new MarketingError('CONFIG_INVALID', `rango demasiado amplio: ${all.length} días (máximo ${MAX_DAYS_PER_RUN})`)
  }

  const days = all.filter((day) => day <= today)
  const skippedFuture = all.filter((day) => day > today)
  return { days, skippedFuture }
}

export type BackfillSummary = {
  source: string
  dryRun: boolean
  days: number
  datasets: DatasetName[]
  results: SyncResult[]
  byStatus: Record<SyncStatus, number>
  failures: SyncResult[]
  rows: number
  ok: boolean
  skippedFuture: string[]
}

export type RunBackfillOptions = {
  runtime: Runtime
  args: BackfillArgs
  logger?: Logger
  now?: Date
}

const emptyStatusCount = (): Record<SyncStatus, number> => ({
  success: 0,
  skipped: 0,
  'dry-run': 0,
  'review-empty': 0,
  stale: 0,
  error: 0,
  partial: 0,
})

/** Ejecuta la sincronización de un rango completo con concurrencia limitada. */
export async function runBackfill(options: RunBackfillOptions): Promise<BackfillSummary> {
  const { runtime, args } = options
  const logger = options.logger ?? runtime.logger
  const now = options.now ?? new Date()
  const timeZone = args.timeZone ?? runtime.timeZone

  const descriptors = selectDescriptors(args)
  const { days, skippedFuture } = resolveRange({ from: args.from, to: args.to, timeZone, now })

  if (skippedFuture.length > 0) {
    logger.info('se omiten días futuros', { count: skippedFuture.length, first: skippedFuture[0] })
  }
  logger.info('inicio de importación', {
    source: args.source,
    days: days.length,
    datasets: descriptors.map((descriptor) => descriptor.dataset).join(','),
    dryRun: args.dryRun,
    resume: args.resume,
    force: args.force,
  })

  const tasks = days.flatMap((day) => descriptors.map((descriptor) => ({ day, descriptor })))
  const results: SyncResult[] = new Array(tasks.length)
  let cursor = 0

  const worker = async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= tasks.length) return
      const task = tasks[index]
      const fetcher = runtime.fetcherFor(task.descriptor.source)
      const result = await syncDataset(
        {
          db: args.dryRun ? null : runtime.db,
          fetcher,
          accountIdFor: runtime.accountIdFor,
          timeZone,
          logger,
          resume: args.resume,
          force: args.force,
          strictTotals: args.strictTotals,
          batchSize: args.batchSize ?? undefined,
        },
        task.descriptor,
        task.day,
      )
      results[index] = result
      if (args.verbose || result.status !== 'success') {
        logger.info('dataset procesado', {
          dataset: result.dataset,
          day: result.day,
          status: result.status,
          rows: result.rows,
          duplicates: result.duplicates,
          runId: result.runId ?? null,
          errorCode: result.errorCode ?? null,
        })
      }
    }
  }

  const workers = Array.from({ length: Math.min(args.concurrency, tasks.length) }, worker)
  await Promise.all(workers)

  const byStatus = emptyStatusCount()
  for (const result of results) byStatus[result.status] += 1

  const failures = results.filter(
    (result) => result.status === 'error' || result.status === 'partial' || result.status === 'review-empty' || result.status === 'stale',
  )

  return {
    source: args.source,
    dryRun: args.dryRun,
    days: days.length,
    datasets: descriptors.map((descriptor) => descriptor.dataset),
    results,
    byStatus,
    failures,
    rows: results.reduce((total, result) => total + result.rows, 0),
    ok: failures.length === 0,
    skippedFuture,
  }
}

function selectDescriptors(args: BackfillArgs): DatasetDescriptor[] {
  const descriptors = resolveDatasets(args.source)
  if (args.datasets.length === 0) return descriptors
  const filtered = descriptors.filter((descriptor) => args.datasets.includes(descriptor.dataset))
  if (filtered.length === 0) {
    throw new MarketingError('CONFIG_INVALID', 'los --dataset indicados no pertenecen a --source')
  }
  return filtered
}

export type IncrementalOptions = {
  runtime: Runtime
  logger?: Logger
  now?: Date
  ga4Days?: number
  adsDays?: number
  dryRun?: boolean
  timeZone?: string
}

/**
 * Ventana de la sincronización diaria: los últimos días CERRADOS.
 * GA4 se relee 3 días (los datos de atribución se ajustan tarde) y Ads 7
 * (las conversiones se atribuyen con retraso).
 */
export async function runIncremental(options: IncrementalOptions): Promise<BackfillSummary[]> {
  const now = options.now ?? new Date()
  const timeZone = options.timeZone ?? options.runtime.timeZone
  const ga4Days = options.ga4Days ?? 3
  const adsDays = options.adsDays ?? 7

  const windows: Array<{ source: string; days: number }> = [
    { source: 'ga4', days: ga4Days },
    { source: 'google_ads', days: adsDays },
  ]

  const summaries: BackfillSummary[] = []
  for (const window of windows) {
    const descriptors = resolveDatasets(window.source)
    const args: BackfillArgs = {
      source: window.source,
      // `--to` es ayer, así que el rango cubre `window.days` días cerrados.
      from: addDays(todayIn(timeZone, now), -window.days),
      to: 'yesterday',
      datasets: descriptors.map((descriptor) => descriptor.dataset),
      resume: false,
      force: false,
      dryRun: options.dryRun ?? false,
      strictTotals: false,
      concurrency: DEFAULT_CONCURRENCY,
      batchSize: null,
      timeZone,
      verbose: false,
      help: false,
    }
    summaries.push(await runBackfill({ runtime: options.runtime, args, logger: options.logger, now }))
  }

  return summaries
}

export { DATASET_NAMES }
