// @vitest-environment node
/**
 * Integridad del contrato SQL v2.1 en un Postgres aislado: estructura, RLS,
 * idempotencia y acceso de cliente denegado (catálogo y en vivo).
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it, afterAll } from 'vitest'

import { CONTRACT_SHA256 } from '../../lib/marketing/types.generated'
import { DEFAULT_SQL_PATH, createHarness } from './helpers/pglite'

const sql = readFileSync(DEFAULT_SQL_PATH, 'utf8')

describe('contrato SQL (docs/Daniela_v2.sql)', () => {
  it('coincide con el hash con el que se generaron los tipos', () => {
    expect(createHash('sha256').update(sql).digest('hex')).toBe(CONTRACT_SHA256)
  })

  it('aplica, es idempotente y deja 13 tablas, 10 vistas y 10 triggers', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const tables = await harness.rows<{ relname: string }>(
      `select relname from pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'r' and left(relname, 4) = 'mkt_'
        order by 1`,
    )
    expect(tables).toHaveLength(13)

    const views = await harness.rows<{ relname: string }>(
      `select relname from pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'v' and left(relname, 6) = 'mkt_v_'
        order by 1`,
    )
    expect(views).toHaveLength(10)

    const triggers = await harness.rows<{ n: number }>(
      `select count(*)::int as n from pg_trigger
        where tgfoid = 'public.mkt_check_open()'::regprocedure and not tgisinternal`,
    )
    expect(triggers[0].n).toBe(10)

    // Re-aplicar no debe fallar ni duplicar objetos.
    await harness.pglite.exec(sql)
    const again = await harness.rows<{ n: number }>(
      `select count(*)::int as n from pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'r' and left(relname, 4) = 'mkt_'`,
    )
    expect(again[0].n).toBe(13)
  })

  it('deniega la lectura a anon y authenticated (catálogo y en vivo)', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const leaked = await harness.rows<{ relname: string }>(
      `select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace
          and (left(c.relname, 4) = 'mkt_' or left(c.relname, 6) = 'mkt_v_')
          and (has_table_privilege('anon', c.oid, 'select')
               or has_table_privilege('authenticated', c.oid, 'select'))`,
    )
    expect(leaked).toEqual([])

    for (const role of ['anon', 'authenticated']) {
      for (const target of ['public.mkt_runs', 'public.mkt_v_ga4_totals', 'public.mkt_publish']) {
        await expect(harness.pglite.exec(`set role ${role}; select * from ${target} limit 1; reset role;`)).rejects.toThrow()
      }
    }
  })

  it('solo service_role tiene privilegios sobre las tablas mkt_*', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const granted = await harness.rows<{ n: number }>(
      `select count(*)::int as n from pg_class c
        where c.relnamespace = 'public'::regnamespace and left(c.relname, 4) = 'mkt_'
          and c.relkind in ('r', 'p')
          and has_table_privilege('service_role', c.oid, 'select,insert,update')`,
    )
    expect(granted[0].n).toBe(13)
  })
})
