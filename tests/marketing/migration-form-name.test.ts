// @vitest-environment node
/**
 * Migración v2.1 → v2.2 (`form_name` en `mkt_ga4_events`) sobre Postgres aislado.
 *
 * El test NO toca ninguna base real: aplica el contrato en PGlite, lo degrada a
 * v2.1 (columna y clave primaria antiguas), mete filas históricas, ejecuta la
 * migración **dos veces** y comprueba que:
 *
 *   1. la columna queda al final, `not null` y con `default '(not set)'`;
 *   2. no se pierde ni se modifica ninguna fila histórica;
 *   3. la clave primaria admite dos filas iguales salvo `form_name`;
 *   4. la vista `mkt_v_ga4_events` expone `form_name` y sigue filtrando por run;
 *   5. RLS y permisos siguen igual (anon/authenticated sin lectura);
 *   6. es idempotente (segunda pasada sin efecto).
 */

import { readFileSync } from 'node:fs'

import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const CONTRACT = readFileSync('docs/Daniela_v2.sql', 'utf8')
const MIGRATION = readFileSync('docs/migrations/2026-12-19-form_name.sql', 'utf8')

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

/**
 * Devuelve la base al estado v2.1 exacto: sin `form_name`, con la clave primaria
 * antigua y la vista sin la columna nueva.
 */
const DOWNGRADE_TO_V21 = `
  revoke all on public.mkt_v_ga4_events from public, anon, authenticated, service_role;
  drop view public.mkt_v_ga4_events;
  alter table public.mkt_ga4_events drop constraint mkt_ga4_events_pkey;
  alter table public.mkt_ga4_events drop column form_name;
  alter table public.mkt_ga4_events
    add primary key (run_id,event_name,page_path,source,medium,campaign_id,
                     campaign_name,event_channel,event_location,page_context);
  create or replace view public.mkt_v_ga4_events with (security_invoker=true) as
   select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
   from public.mkt_ga4_events f join public.mkt_runs r on r.id=f.run_id
   where r.is_current and r.status='success';
  revoke all on public.mkt_v_ga4_events from public,anon,authenticated;
  grant select on public.mkt_v_ga4_events to service_role;
`

/** Fila histórica: las tres del periodo 20-nov…17-dic, sin `form_name`. */
const HISTORICAL = [
  { event_name: 'click_whatsapp', event_count: 19 },
  { event_name: 'click_contact_form', event_count: 8 },
  { event_name: 'form_submit', event_count: 4 },
]

type Row = { event_name: string; event_count: number; form_name: string }

async function createV21Database(): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(BOOTSTRAP_ROLES)
  await db.exec(CONTRACT)
  await db.exec(DOWNGRADE_TO_V21)
  return db
}

/** Inserta un run abierto con sus filas y lo publica (trigger `mkt_check_open`). */
async function loadRun(
  db: PGlite,
  day: string,
  rows: Array<Record<string, unknown>>,
): Promise<number> {
  const run = await db.query<{ id: number }>(
    `insert into public.mkt_runs (dataset,account_id,day,source_tz,status)
     values ('ga4_events','537600524',$1,'Europe/Madrid','running') returning id`,
    [day],
  )
  const runId = Number(run.rows[0].id)
  for (const row of rows) {
    const columns = Object.keys(row)
    await db.query(
      `insert into public.mkt_ga4_events (run_id,${columns.join(',')})
       values ($1,${columns.map((_, index) => `$${index + 2}`).join(',')})`,
      [runId, ...columns.map((column) => row[column])],
    )
  }
  await db.query('select public.mkt_publish($1::bigint,$2::bigint,false)', [runId, rows.length])
  return runId
}

const historicalRow = (row: { event_name: string; event_count: number }) => ({
  event_name: row.event_name,
  page_path: '/contacto',
  source: 'google',
  medium: 'organic',
  campaign_id: '(not set)',
  campaign_name: '(not set)',
  event_channel: '(not set)',
  event_location: '(not set)',
  page_context: '(not set)',
  event_count: row.event_count,
  total_users: row.event_count,
  key_events: '0.00000000',
})

describe('migración v2.1 → v2.2 · form_name', () => {
  let db: PGlite
  let before: Row[] = []

  beforeAll(async () => {
    db = await createV21Database()
    await loadRun(db, '2026-12-16', HISTORICAL.map(historicalRow))
    // Estado de partida real: v2.1 no conoce `form_name`.
    const columns = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='mkt_ga4_events'`,
    )
    expect(columns.rows.map((row) => row.column_name)).not.toContain('form_name')
    const initial = await db.query<Row>(
      'select event_name, event_count from public.mkt_v_ga4_events order by event_name',
    )
    before = initial.rows.map((row) => ({ ...row, form_name: '(not set)' }))
    expect(before).toHaveLength(HISTORICAL.length)
  }, 60_000)

  afterAll(async () => {
    await db?.close()
  })

  it('añade la columna al final, not null y con valor por defecto', async () => {
    await db.exec(MIGRATION)

    const columns = await db.query<{
      column_name: string
      is_nullable: string
      column_default: string | null
      ordinal_position: number
    }>(
      `select column_name, is_nullable, column_default, ordinal_position
         from information_schema.columns
        where table_schema='public' and table_name='mkt_ga4_events'
        order by ordinal_position`,
    )
    const last = columns.rows[columns.rows.length - 1]
    // Al final a propósito: así `f.*` la añade también al final de la vista.
    expect(last.column_name).toBe('form_name')
    expect(last.is_nullable).toBe('NO')
    expect(last.column_default).toBe("'(not set)'::text")
  })

  it('conserva todas las filas históricas y las marca como (not set)', async () => {
    const after = await db.query<Row>(
      'select event_name, event_count, form_name from public.mkt_v_ga4_events order by event_name',
    )
    // Ni una fila perdida ni un contador cambiado: solo aparece la columna nueva
    // con `(not set)`, que es lo que cuenta como «no atribuido».
    expect(after.rows).toEqual(before)
  })

  it('amplía la clave primaria para que quepan dos formularios distintos', async () => {
    const pk = await db.query<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid='public.mkt_ga4_events'::regclass and contype='p'`,
    )
    expect(pk.rows).toHaveLength(1)
    expect(pk.rows[0].def).toContain('form_name')

    // Las dos filas son idénticas salvo `form_name`: antes colisionaban.
    await loadRun(db, '2026-12-17', [
      { ...historicalRow({ event_name: 'form_submit', event_count: 2 }), form_name: 'lead_form_success' },
      {
        ...historicalRow({ event_name: 'form_submit', event_count: 1 }),
        form_name: 'free_call_form_success',
      },
    ])

    const rows = await db.query<Row>(
      `select event_name, event_count, form_name from public.mkt_v_ga4_events
        where form_name <> '(not set)' order by form_name`,
    )
    expect(rows.rows).toEqual([
      { event_name: 'form_submit', event_count: 1, form_name: 'free_call_form_success' },
      { event_name: 'form_submit', event_count: 2, form_name: 'lead_form_success' },
    ])
  })

  it('la vista expone form_name y sigue mostrando solo el run vigente', async () => {
    const viewColumns = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='mkt_v_ga4_events'`,
    )
    expect(viewColumns.rows.map((row) => row.column_name)).toContain('form_name')

    // Dos días distintos: la vista no mezcla runs ni deja duplicados.
    const rows = await db.query<{ day: string; n: number }>(
      `select day::text as day, count(*)::int as n from public.mkt_v_ga4_events group by day order by day`,
    )
    expect(rows.rows).toEqual([
      { day: '2026-12-16', n: 3 },
      { day: '2026-12-17', n: 2 },
    ])
  })

  it('mantiene RLS y los permisos existentes', async () => {
    const tables = await db.query<{
      rls: boolean
      service_select: boolean
      service_insert: boolean
      anon_select: boolean
      user_select: boolean
    }>(
      `select relrowsecurity as rls,
              has_table_privilege('service_role', c.oid, 'select') as service_select,
              has_table_privilege('service_role', c.oid, 'insert') as service_insert,
              has_table_privilege('anon', c.oid, 'select') as anon_select,
              has_table_privilege('authenticated', c.oid, 'select') as user_select
         from pg_class c where c.oid = 'public.mkt_ga4_events'::regclass`,
    )
    expect(tables.rows[0]).toEqual({
      rls: true,
      service_select: true,
      service_insert: true,
      anon_select: false,
      user_select: false,
    })

    // Y en vivo: anon no puede leer ni la tabla ni la vista.
    for (const target of ['mkt_ga4_events', 'mkt_v_ga4_events']) {
      await db.exec('set role anon')
      try {
        await expect(db.query(`select * from public.${target} limit 1`)).rejects.toThrow(/denied|permission/i)
      } finally {
        await db.exec('reset role').catch(() => undefined)
      }
    }
    // ...y `service_role` sí (el importador no pierde acceso con la migración).
    await db.exec('set role service_role')
    const asService = await db.query<{ n: number }>('select count(*)::int as n from public.mkt_v_ga4_events')
    await db.exec('reset role').catch(() => undefined)
    expect(Number(asService.rows[0]?.n)).toBe(5)
  })

  it('es idempotente: aplicarla otra vez no cambia nada', async () => {
    const snapshot = async () => ({
      rows: await db.query<Row>(
        `select event_name, event_count, form_name from public.mkt_ga4_events
          order by event_name, form_name, event_count`,
      ),
      pk: await db.query<{ def: string }>(
        `select pg_get_constraintdef(oid) as def from pg_constraint
          where conrelid='public.mkt_ga4_events'::regclass and contype='p'`,
      ),
      checks: await db.query<{ conname: string }>(
        `select conname from pg_constraint
          where conrelid='public.mkt_ga4_events'::regclass and contype='c'
          order by conname`,
      ),
    })

    const first = await snapshot()
    await db.exec(MIGRATION)
    await db.exec(MIGRATION)
    const second = await snapshot()

    expect(second.rows.rows).toEqual(first.rows.rows)
    expect(second.pk.rows).toEqual(first.pk.rows)
    expect(second.checks.rows).toEqual(first.checks.rows)
    // Una sola restricción de longitud: no se duplica en cada pasada.
    expect(second.checks.rows.filter((row) => row.conname === 'mkt_ga4_events_form_name_len')).toHaveLength(1)
  })
})
