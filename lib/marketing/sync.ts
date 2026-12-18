/**
 * Sincronización de un dataset para un día local.
 *
 * Orden estricto (contrato v2.1):
 *   1. comprobar si ya hay un run vigente (`--resume`);
 *   2. crear `mkt_runs` en `running` ANTES de leer la API;
 *   3. leer, validar forma y agrupar por clave primaria;
 *   4. `upsert` de todas las filas dentro del mismo `run_id`;
 *   5. publicar con `mkt_publish(p_run, p_expected, p_limited)`.
 *
 * Cualquier fallo posterior a la creación del run lo cierra como `partial`
 * (si ya se escribieron filas) o `error`, siempre que siga en `running`.
 */

import type { DataSource, DatasetDescriptor, DatasetName } from './datasets'
import type { MarketingDb } from './db'
import { asMarketingError, MarketingError, type MarketingErrorCode } from './errors'
import type { Logger } from './logger'
import { dedupeRows } from './normalize'
import { assertCurrency, closeRun, findCurrentRun, openRun, publishRun, writeRows } from './runs'
import { assertRowShape, validateTotals } from './validate'

export type Preflight = {
  currency?: string | null
  /** Zona horaria declarada por la cuenta de Google Ads (`customer.time_zone`). */
  timeZone?: string | null
  limited?: boolean
  notes?: string[]
}

export type FetchedDataset = {
  rows: Array<Record<string, unknown>>
  currency?: string | null
  limited?: boolean
  notes?: string[]
  /** Valor de control para validar los totales (p. ej. `key_events` del informe de totales). */
  totals?: { metric: string; expected: number | string }
}

export type DatasetFetcher = {
  /** Se ejecuta antes de crear el run: solo para datos que el run necesita (divisa). */
  preflight?: (descriptor: DatasetDescriptor, day: string) => Promise<Preflight>
  fetch: (descriptor: DatasetDescriptor, day: string) => Promise<FetchedDataset>
}

export type SyncStatus =
  | 'success'
  | 'skipped'
  | 'dry-run'
  | 'review-empty'
  | 'stale'
  | 'error'
  | 'partial'

export type SyncResult = {
  dataset: DatasetName
  day: string
  status: SyncStatus
  rows: number
  written: number
  duplicates: number
  runId: number | null
  limited: boolean
  durationMs: number
  errorCode?: MarketingErrorCode | string
  message?: string
  notes?: string[]
  /**
   * Filas ya deduplicadas tal como se escribirían. Solo se adjuntan cuando el
   * contexto lo pide (`collectRows`), para no retener en memoria datasets
   * grandes en una ejecución normal.
   */
  data?: Array<Record<string, unknown>>
}

export type SyncContext = {
  /** `null` = simulación: no se escribe nada en la base de datos. */
  db: MarketingDb | null
  fetcher: DatasetFetcher
  accountIdFor: (source: DataSource) => string
  timeZone: string
  logger: Logger
  /** Omite los datasets que ya tienen un run vigente con éxito. */
  resume?: boolean
  /** Repite aunque exista un run vigente. No anula las protecciones del contrato. */
  force?: boolean
  /** Convierte una diferencia de totales en error en vez de aviso. */
  strictTotals?: boolean
  batchSize?: number
  /** Adjunta las filas deduplicadas al resultado (resumen agregado). */
  collectRows?: boolean
  now?: () => number
}

const DB_STATUS: Partial<Record<string, SyncStatus>> = {
  REVIEW_EMPTY: 'review-empty',
  STALE_RUN: 'stale',
}

/** Errores de configuración que deben abortar la ejecución completa, no un dataset. */
const FATAL_CODES: MarketingErrorCode[] = ['CONFIG_MISSING', 'CONFIG_INVALID']

export async function syncDataset(
  ctx: SyncContext,
  descriptor: DatasetDescriptor,
  day: string,
): Promise<SyncResult> {
  const clock = ctx.now ?? (() => Date.now())
  const started = clock()
  const dryRun = ctx.db == null
  const accountId = ctx.accountIdFor(descriptor.source)
  const base = { dataset: descriptor.dataset, day, accountId }
  const done = (partial: Omit<SyncResult, 'durationMs' | 'dataset' | 'day'>): SyncResult => ({
    dataset: descriptor.dataset,
    day,
    durationMs: clock() - started,
    ...partial,
  })

  let runId: number | null = null
  let written = 0

  try {
    if (!dryRun && ctx.resume && !ctx.force) {
      const current = await findCurrentRun(ctx.db as MarketingDb, {
        dataset: descriptor.dataset,
        accountId,
        day,
      })
      if (current && current.status === 'success') {
        ctx.logger.info('dataset ya sincronizado; se omite', { ...base, runId: current.id })
        return done({
          status: 'skipped',
          rows: current.row_count ?? 0,
          written: 0,
          duplicates: 0,
          runId: current.id,
          limited: false,
        })
      }
    }

    const preflight = (await ctx.fetcher.preflight?.(descriptor, day)) ?? {}
    const currency = descriptor.requiresCurrency ? assertCurrency(preflight.currency) : null
    const sourceTz = preflight.timeZone ?? ctx.timeZone

    if (!dryRun) {
      const run = await openRun(ctx.db as MarketingDb, {
        dataset: descriptor.dataset,
        accountId,
        day,
        sourceTz,
        currency,
        limited: preflight.limited ?? false,
      })
      runId = run.id
    }

    const fetched = await ctx.fetcher.fetch(descriptor, day)
    assertRowShape(fetched.rows, descriptor)

    const rows = dedupeRows(fetched.rows, descriptor.primaryKey, { sum: descriptor.sumMetrics })
    const duplicates = fetched.rows.length - rows.length
    const limited = Boolean(preflight.limited || fetched.limited)
    const notes = [...(preflight.notes ?? []), ...(fetched.notes ?? [])]

    if (fetched.totals) {
      const check = validateTotals({
        rows,
        metric: fetched.totals.metric,
        expected: fetched.totals.expected,
      })
      if (!check.ok) {
        const message = `totales de ${descriptor.dataset} no cuadran: ${check.metric} esperado ${check.expected}, obtenido ${check.actual}`
        if (ctx.strictTotals) {
          throw new MarketingError('TOTALS_MISMATCH', message, { details: { dataset: descriptor.dataset } })
        }
        ctx.logger.warn(message, { ...base, delta: check.delta })
      }
    }

    if (dryRun) {
      ctx.logger.info('simulación completada (sin escrituras)', {
        ...base,
        rows: rows.length,
        duplicates,
        limited,
      })
      return done({
        status: 'dry-run',
        rows: rows.length,
        written: 0,
        duplicates,
        runId: null,
        limited,
        notes,
        ...(ctx.collectRows ? { data: rows } : {}),
      })
    }

    written = await writeRows(ctx.db as MarketingDb, descriptor, runId as number, rows, {
      batchSize: ctx.batchSize,
    })
    if (written !== rows.length) {
      throw new MarketingError('ROW_COUNT_MISMATCH', `escritas ${written} de ${rows.length} filas`, {
        details: { dataset: descriptor.dataset },
      })
    }

    await publishRun(ctx.db as MarketingDb, runId as number, rows.length, limited)
    ctx.logger.info('dataset publicado', { ...base, rows: rows.length, duplicates, limited, runId })

    return done({
      status: 'success',
      rows: rows.length,
      written,
      duplicates,
      runId,
      limited,
      notes,
      ...(ctx.collectRows ? { data: rows } : {}),
    })
  } catch (error) {
    const failure = asMarketingError(error)
    if (FATAL_CODES.includes(failure.code)) throw failure

    if (runId != null) {
      const writtenCount = Number(failure.details.written ?? written)
      const status: SyncStatus = DB_STATUS[failure.code] ?? (writtenCount > 0 ? 'partial' : 'error')
      const closed = await closeRun(ctx.db as MarketingDb, runId, {
        status: status === 'partial' ? 'partial' : 'error',
        errorCode: failure.code,
        rowCount: writtenCount,
      }).catch(() => false)
      if (!closed) {
        ctx.logger.warn('el run ya no estaba en `running`: no se modificó', { ...base, runId })
      }
      ctx.logger.error(`fallo al sincronizar ${descriptor.dataset}`, {
        ...base,
        runId,
        code: failure.code,
        detail: failure.message,
      })
      return done({
        status,
        rows: writtenCount,
        written: writtenCount,
        duplicates: 0,
        runId,
        limited: false,
        errorCode: failure.code,
        message: failure.message,
      })
    }

    ctx.logger.error(`fallo antes de abrir el run de ${descriptor.dataset}`, {
      ...base,
      code: failure.code,
      detail: failure.message,
    })
    return done({
      status: 'error',
      rows: 0,
      written: 0,
      duplicates: 0,
      runId: null,
      limited: false,
      errorCode: failure.code,
      message: failure.message,
    })
  }
}

export function isSuccessful(result: SyncResult): boolean {
  return result.status === 'success' || result.status === 'skipped' || result.status === 'dry-run'
}
