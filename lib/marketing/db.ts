/**
 * Acceso a datos de marketing.
 *
 * `MarketingDb` es la costura entre la lógica de sincronización y el motor real:
 * en producción la implementa `@supabase/supabase-js` (clave de servicio); en
 * los tests la implementa PGlite con el contrato `docs/Daniela_v2.sql` aplicado.
 * Así los tests ejercitan los triggers, el RLS y `mkt_publish` de verdad, sin
 * tocar ninguna base real.
 */

import type { MarketingClient } from './supabase'
import type { MktRunsInsert, MktRunsRow } from './types.generated'
import type { TableName } from './datasets'

export type DbError = { message: string; code?: string | null; details?: string | null }
export type DbResult<T> = { data: T | null; error: DbError | null; count?: number | null }

export type RunSummary = Pick<MktRunsRow, 'id' | 'status' | 'row_count' | 'is_current'>

/** Campos que la integración puede actualizar de un run (nunca la clave ni `dataset`). */
export type RunPatch = Partial<
  Pick<MktRunsRow, 'status' | 'error_code' | 'finished_at' | 'row_count' | 'limited' | 'is_current' | 'currency'>
>

export type MarketingDb = {
  /** Inserta un run en estado `running` y devuelve su id. */
  insertRun: (values: MktRunsInsert) => Promise<DbResult<{ id: number }>>
  /** Run vigente (`is_current`) para (dataset, cuenta, día). */
  currentRun: (filter: { dataset: string; account_id: string; day: string }) => Promise<DbResult<RunSummary>>
  /** Upsert por clave primaria dentro del mismo `run_id`. */
  upsertRows: (
    table: TableName,
    rows: readonly Record<string, unknown>[],
    onConflict: string,
  ) => Promise<DbResult<null>>
  /** Cierra un run solo si sigue en `running`. `count` = filas realmente afectadas. */
  updateRun: (id: number, patch: RunPatch) => Promise<DbResult<null> & { count?: number | null }>
  /** Publicación atómica (`public.mkt_publish`). */
  publish: (args: { p_run: number; p_expected: number; p_limited: boolean }) => Promise<DbResult<null>>
}

type UntypedTable = {
  upsert: (
    rows: readonly Record<string, unknown>[],
    options: { onConflict: string },
  ) => PromiseLike<{ error: DbError | null }>
}

/** Implementación real sobre supabase-js con la clave de servicio. */
export function createSupabaseDb(client: MarketingClient): MarketingDb {
  return {
    async insertRun(values) {
      const { data, error } = await client.from('mkt_runs').insert(values).select('id').single()
      return { data: data ?? null, error: error ?? null }
    },

    async currentRun(filter) {
      const { data, error } = await client
        .from('mkt_runs')
        .select('id,status,row_count,is_current')
        .eq('dataset', filter.dataset)
        .eq('account_id', filter.account_id)
        .eq('day', filter.day)
        .eq('is_current', true)
        .maybeSingle()
      return { data: data ?? null, error: error ?? null }
    },

    async upsertRows(table, rows, onConflict) {
      // Único punto sin tipos generados: el nombre de tabla es dinámico.
      const untyped = client as unknown as { from: (name: string) => UntypedTable }
      const { error } = await untyped.from(table).upsert(rows, { onConflict })
      return { data: null, error: error ?? null }
    },

    async updateRun(id, patch) {
      // El cliente generado espera la forma de `Insert`; el patch ya está
      // restringido a columnas actualizables por el tipo `RunPatch`.
      const { data, error } = await client
        .from('mkt_runs')
        .update(patch as MktRunsInsert)
        .eq('id', id)
        .eq('status', 'running')
        .select('id')
      return { data: null, error: error ?? null, count: data?.length ?? 0 }
    },

    async publish(args) {
      const { error } = await client.rpc('mkt_publish', args)
      return { data: null, error: error ?? null }
    },
  }
}
