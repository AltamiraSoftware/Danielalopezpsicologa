/**
 * Ciclo de vida de `mkt_runs` y publicación atómica.
 *
 * Contrato respetado:
 * - el run se crea ANTES de leer los datos del dataset (queda en `running`);
 * - las filas se escriben siempre dentro de ese `run_id` (los triggers
 *   `mkt_check_open` rechazan escrituras en runs cerrados);
 * - la publicación se hace con `public.mkt_publish(p_run, p_expected, p_limited)`,
 *   que comprueba el recuento, evita pisar un run más nuevo (`STALE_RUN`) y no
 *   sobrescribe datos buenos con un resultado vacío (`REVIEW_EMPTY`);
 * - `partial` / `error` solo se aplican a runs todavía en `running`.
 */

import type { DataSource, DatasetDescriptor, DatasetName } from './datasets'
import type { MarketingDb, RunPatch } from './db'
import { fromPostgrestError, MarketingError } from './errors'
import { assertIsoDate } from './dates'

export type RunHandle = {
  id: number
  dataset: DatasetName
  accountId: string
  day: string
}

export type OpenRunInput = {
  dataset: DatasetName
  accountId: string
  day: string
  sourceTz: string
  currency?: string | null
  limited?: boolean
}

export function assertAccountId(accountId: string, source: DataSource): string {
  if (!/^\d+$/.test(accountId)) {
    throw new MarketingError('CONFIG_INVALID', `account_id inválido para ${source}: se esperan solo dígitos`)
  }
  return accountId
}

export function assertCurrency(currency: string | null | undefined): string {
  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    throw new MarketingError('SCHEMA_MISMATCH', 'la cuenta de Google Ads no devolvió una divisa ISO-4217 válida')
  }
  return currency
}

/** Crea el run en estado `running`. */
export async function openRun(db: MarketingDb, input: OpenRunInput): Promise<RunHandle> {
  assertIsoDate(input.day, 'día del run')
  const accountId = assertAccountId(input.accountId, input.dataset.startsWith('ads_') ? 'google_ads' : 'ga4')

  const values = {
    dataset: input.dataset,
    account_id: accountId,
    day: input.day,
    source_tz: input.sourceTz,
    currency: input.currency ?? null,
    status: 'running' as const,
    limited: input.limited ?? false,
  }

  const { data, error } = await db.insertRun(values)
  if (error || !data) {
    throw fromPostgrestError(error ?? { message: 'no se pudo abrir el run' })
  }
  return { id: data.id, dataset: input.dataset, accountId, day: input.day }
}

/** Run vigente para (dataset, cuenta, día), o `null`. */
export async function findCurrentRun(
  db: MarketingDb,
  filter: { dataset: DatasetName; accountId: string; day: string },
): Promise<{ id: number; status: string; row_count: number | null } | null> {
  const { data, error } = await db.currentRun({
    dataset: filter.dataset,
    account_id: filter.accountId,
    day: filter.day,
  })
  if (error) throw fromPostgrestError(error)
  return data ? { id: data.id, status: data.status, row_count: data.row_count } : null
}

/**
 * Cierra un run con `partial` o `error`. Solo afecta a runs en `running`, de
 * modo que un cierre tardío no puede reescribir un run ya publicado.
 */
export async function closeRun(
  db: MarketingDb,
  runId: number,
  options: { status: 'partial' | 'error'; errorCode: string; rowCount?: number | null },
): Promise<boolean> {
  const errorCode = options.errorCode.slice(0, 60).toUpperCase().replace(/[^A-Z0-9_]/g, '_')
  const patch: RunPatch = {
    status: options.status,
    error_code: errorCode,
    finished_at: new Date().toISOString(),
  }
  if (options.rowCount != null) patch.row_count = options.rowCount

  const { error, count } = await db.updateRun(runId, patch)
  if (error) throw fromPostgrestError(error)
  return (count ?? 0) > 0
}

/** Publica el run de forma atómica. Devuelve el error del contrato si falla. */
export async function publishRun(
  db: MarketingDb,
  runId: number,
  expected: number,
  limited = false,
): Promise<void> {
  const { error } = await db.publish({ p_run: runId, p_expected: expected, p_limited: limited })
  if (error) throw fromPostgrestError(error)
}

/** Escribe las filas en lotes dentro del mismo run. Devuelve cuántas se enviaron. */
export async function writeRows(
  db: MarketingDb,
  descriptor: DatasetDescriptor,
  runId: number,
  rows: readonly Record<string, unknown>[],
  options: { batchSize?: number } = {},
): Promise<number> {
  const batchSize = options.batchSize ?? 500
  const onConflict = descriptor.primaryKey.join(',')
  let written = 0

  for (let index = 0; index < rows.length; index += batchSize) {
    // `dataset` es una columna generada por el contrato: enviarla haría fallar
    // el insert. Se elimina por si el fetcher la incluyera.
    const batch = rows.slice(index, index + batchSize).map((row) => {
      const { dataset: _ignored, ...rest } = row as Record<string, unknown>
      return { ...rest, run_id: runId }
    })
    const { error } = await db.upsertRows(descriptor.table, batch, onConflict)
    if (error) {
      const failure = fromPostgrestError(error)
      // Las filas de los lotes anteriores ya están escritas: el llamante necesita
      // saber cuántas para cerrar el run como `partial` en vez de `error`.
      throw new MarketingError(failure.code, failure.message, {
        retryable: failure.retryable,
        details: { ...failure.details, written },
        cause: failure,
      })
    }
    written += batch.length
  }

  return written
}
