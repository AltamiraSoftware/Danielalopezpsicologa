/**
 * Verifica el contrato SQL local (docs/Daniela_v2.sql) sobre un Postgres aislado
 * (PGlite, en memoria). NO toca ninguna base real: sin red, sin credenciales.
 *
 * Comprueba:
 *   1. El SQL aplica de una sola pasada (fresh apply).
 *   2. Quedan 13 tablas mkt_* con RLS activo y sin lectura para anon/authenticated.
 *   3. Hay 10 triggers de escritura (mkt_check_open) y 10 vistas mkt_v_*.
 *   4. Es re-aplicable (idempotente) sin errores.
 *   5. La lectura de cliente sigue bloqueada.
 *
 * Uso:  node scripts/verify-contract-sql.ts [--sql=docs/Daniela_v2.sql]
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const SQL_PATH = arg('sql', 'docs/Daniela_v2.sql')

const fail = (msg: string): never => {
  console.error(`FALLO: ${msg}`)
  process.exit(1)
}

const main = async (): Promise<void> => {
  const sql = readFileSync(SQL_PATH, 'utf8')
  const sha = createHash('sha256').update(sql).digest('hex')
  console.log(`contrato   : ${SQL_PATH}`)
  console.log(`cabecera   : ${sql.split('\n')[0]}`)
  console.log(`sha256     : ${sha}`)
  console.log(`bytes      : ${sql.length}`)

  const db = new PGlite()

  // 0. Bootstrap de roles: PGlite no trae los roles de Supabase, los creamos
  //    vacíos para poder aplicar el contrato tal cual (revoke/grant los nombran).
  await db.exec(`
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
  `)

  // 1. Aplicación limpia -----------------------------------------------------
  try {
    await db.exec(sql)
  } catch (err) {
    fail(`el contrato no aplica en limpio: ${(err as Error).message}`)
  }
  console.log('\n[1] fresh apply .................. OK')

  // 2/3. Estructura resultante -----------------------------------------------
  const tables = await db.query<{ relname: string; anon_read: boolean; user_read: boolean; rls: boolean }>(
    `select relname, relrowsecurity as rls,
            has_table_privilege('anon', oid, 'select') as anon_read,
            has_table_privilege('authenticated', oid, 'select') as user_read
       from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r'
        and left(relname, 4) = 'mkt_'
      order by 1`,
  )
  if (tables.rows.length !== 13) fail(`esperaba 13 tablas, hay ${tables.rows.length}`)
  const rlsOff = tables.rows.filter((r) => !r.rls).map((r) => r.relname)
  if (rlsOff.length) fail(`tablas sin RLS: ${rlsOff.join(', ')}`)
  const readable = tables.rows.filter((r) => r.anon_read || r.user_read).map((r) => r.relname)
  if (readable.length) fail(`tablas legibles por anon/authenticated: ${readable.join(', ')}`)
  console.log(`[2] ${tables.rows.length} tablas, RLS on, anon/auth denegados ... OK`)

  const triggers = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_trigger
      where tgfoid = 'public.mkt_check_open()'::regprocedure and not tgisinternal`,
  )
  if (triggers.rows[0].n !== 10) fail(`esperaba 10 triggers, hay ${triggers.rows[0].n}`)

  const views = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'v' and left(relname, 6) = 'mkt_v_'`,
  )
  if (views.rows[0].n !== 10) fail(`esperaba 10 vistas, hay ${views.rows[0].n}`)
  console.log(`[3] ${triggers.rows[0].n} triggers, ${views.rows[0].n} vistas ...... OK`)

  // 4. Idempotencia ----------------------------------------------------------
  try {
    await db.exec(sql)
  } catch (err) {
    fail(`el contrato no es re-aplicable: ${(err as Error).message}`)
  }
  const after = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' and left(relname, 4) = 'mkt_'`,
  )
  if (after.rows[0].n !== 13) fail(`tras re-aplicar hay ${after.rows[0].n} tablas`)
  console.log('[4] re-aplicable (idempotente) .... OK')

  // 5. Sin lectura de cliente ------------------------------------------------
  const priv = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_class c
      where c.relnamespace = 'public'::regnamespace
        and (left(c.relname, 4) = 'mkt_' or left(c.relname, 6) = 'mkt_v_')
        and (has_table_privilege('anon', c.oid, 'select')
             or has_table_privilege('authenticated', c.oid, 'select'))`,
  )
  if (priv.rows[0].n !== 0) fail('anon/authenticated conservan lectura sobre objetos mkt_*')

  // ...y además se comprueba en vivo, no solo por catálogo.
  let leaked = false
  for (const target of ['public.mkt_v_ga4_totals', 'public.mkt_runs']) {
    try {
      await db.exec(`set role anon; select * from ${target} limit 1; reset role;`)
      leaked = true
    } catch {
      await db.exec('reset role').catch(() => undefined)
    }
  }
  if (leaked) fail('anon consiguió leer una tabla o vista mkt_*')
  console.log('[5] lectura de cliente bloqueada .. OK')

  console.log('\nCONTRATO OK (Postgres aislado, sin acceso a base real)')
  await db.close()
}

main().catch((err: unknown) => {
  console.error(`FALLO inesperado: ${(err as Error).message}`)
  process.exit(1)
})
