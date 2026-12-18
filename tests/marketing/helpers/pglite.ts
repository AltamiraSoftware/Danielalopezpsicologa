// @vitest-environment node
/**
 * Postgres aislado en memoria (PGlite) con el contrato real aplicado.
 *
 * Los tests ejercitan de verdad los triggers `mkt_check_open`, el índice único
 * `mkt_current`, las comprobaciones de `mkt_publish` y las políticas de acceso:
 * no hay ninguna base real implicada ni credenciales.
 */

import { readFileSync } from 'node:fs'

import { PGlite } from '@electric-sql/pglite'

import type { DbError, DbResult, MarketingDb, RunPatch, RunSummary } from '../../../lib/marketing/db'
import type { TableName } from '../../../lib/marketing/datasets'
import type { MktRunsInsert } from '../../../lib/marketing/types.generated'

export const DEFAULT_SQL_PATH = 'docs/Daniela_v2.sql'

/** PGlite no trae los roles de Supabase; se crean vacíos para poder aplicar el contrato. */
const BOOTSTRAP_ROLES = `
  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then
      create role anon nologin noinherit;
    end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then
      create role authenticated nologin noinherit;
    end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then
      create role service_role nologin noinherit bypassrls;
    end if;
  end $$;
`

const RUN_COLUMNS = ['dataset', 'account_id', 'day', 'source_tz', 'currency', 'status', 'limited'] as const

export type Harness = {
  pglite: PGlite
  client: MarketingDb
  close: () => Promise<void>
  /** Consulta auxiliar tipada para las aserciones. */
  rows: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>
}

function toDbError(error: unknown): DbError {
  const candidate = error as { message?: string; code?: string; detail?: string } | null
  return {
    message: String(candidate?.message ?? error ?? 'error desconocido').slice(0, 300),
    code: candidate?.code ?? null,
    details: candidate?.detail ?? null,
  }
}

function quoteIdent(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error(`identificador no válido: ${value}`)
  return value
}

export async function createHarness(sqlPath: string = DEFAULT_SQL_PATH): Promise<Harness> {
  const pglite = new PGlite()
  await pglite.exec(BOOTSTRAP_ROLES)
  await pglite.exec(readFileSync(sqlPath, 'utf8'))

  const rows = async <T,>(sql: string, params?: unknown[]): Promise<T[]> => {
    const result = await pglite.query<T>(sql, params)
    return result.rows
  }

  const client: MarketingDb = {
    async insertRun(values: MktRunsInsert): Promise<DbResult<{ id: number }>> {
      const source = values as Record<string, unknown>
      const columns = RUN_COLUMNS.filter((column) => source[column] !== undefined)
      const params = columns.map((column) => source[column])
      try {
        const result = await pglite.query<{ id: number | bigint | string }>(
          `insert into public.mkt_runs (${columns.join(',')})
           values (${columns.map((_, index) => `$${index + 1}`).join(',')})
           returning id`,
          params,
        )
        return { data: { id: Number(result.rows[0].id) }, error: null }
      } catch (error) {
        return { data: null, error: toDbError(error) }
      }
    },

    async currentRun(filter): Promise<DbResult<RunSummary>> {
      try {
        const result = await pglite.query<RunSummary>(
          `select id,status,row_count,is_current from public.mkt_runs
            where dataset = $1 and account_id = $2 and day = $3 and is_current
            limit 1`,
          [filter.dataset, filter.account_id, filter.day],
        )
        const row = result.rows[0]
        return { data: row ? { ...row, id: Number(row.id) } : null, error: null }
      } catch (error) {
        return { data: null, error: toDbError(error) }
      }
    },

    async upsertRows(table: TableName, batch: readonly Record<string, unknown>[], onConflict: string) {
      const first = batch[0]
      if (!first) return { data: null, error: null }
      const columns = Object.keys(first).map(quoteIdent)
      const conflict = onConflict.split(',').map((column) => quoteIdent(column.trim()))
      const params: unknown[] = []
      const tuples = batch.map(
        (row) =>
          `(${columns
            .map((column) => {
              params.push((row as Record<string, unknown>)[column])
              return `$${params.length}`
            })
            .join(',')})`,
      )
      const updates = columns
        .filter((column) => !conflict.includes(column))
        .map((column) => `${column} = excluded.${column}`)
      const sql =
        `insert into public.${quoteIdent(table)} (${columns.join(',')}) values ${tuples.join(',')}` +
        ` on conflict (${conflict.join(',')}) do update set ${updates.join(', ')}`
      try {
        await pglite.query(sql, params)
        return { data: null, error: null }
      } catch (error) {
        return { data: null, error: toDbError(error) }
      }
    },

    async updateRun(id: number, patch: RunPatch) {
      const entries = Object.entries(patch).filter(([, value]) => value !== undefined)
      const params: unknown[] = [id]
      const assignments = entries.map(([column, value]) => {
        params.push(value)
        return `${quoteIdent(column)} = $${params.length}`
      })
      try {
        const result = await pglite.query<{ id: number }>(
          `update public.mkt_runs set ${assignments.join(', ')}
            where id = $1 and status = 'running' returning id`,
          params,
        )
        return { data: null, error: null, count: result.rows.length }
      } catch (error) {
        return { data: null, error: toDbError(error), count: 0 }
      }
    },

    async publish(args) {
      try {
        await pglite.query('select public.mkt_publish($1::bigint, $2::bigint, $3::boolean)', [
          args.p_run,
          args.p_expected,
          args.p_limited,
        ])
        return { data: null, error: null }
      } catch (error) {
        return { data: null, error: toDbError(error) }
      }
    },
  }

  return {
    pglite,
    client,
    rows,
    close: () => pglite.close(),
  }
}
