-- Migración v2.1 → v2.2: `form_name` en public.mkt_ga4_events
--
-- PARA QUÉ
--   Distinguir, dentro de `form_submit`, el formulario de contacto
--   (`lead_form_success`) del de llamada gratuita (`free_call_form_success`), y
--   dejar los envíos históricos sin atribuir como `(not set)`.
--
-- QUÉ HACE
--   1. Añade `form_name` AL FINAL de la tabla, `not null` y con
--      `default '(not set)'`. En Postgres 11+ esto NO reescribe la tabla: las
--      filas existentes pasan a *leer* el valor por defecto `(not set)`.
--   2. Amplía la clave primaria para que dos filas iguales salvo `form_name`
--      puedan coexistir.
--   3. Rehace la vista para que exponga la columna nueva.
--
-- POR QUÉ NO HAY `UPDATE` SOBRE EL HISTÓRICO
--   `mkt_ga4_events` tiene el trigger `mkt_check_open`, que rechaza escribir en
--   cualquier run que no esté `running`. Un `update ... set form_name` fallaría
--   con `RUN_CLOSED` en todos los runs ya publicados. El valor por defecto de
--   `add column` consigue lo mismo sin tocar una sola fila y sin disparar
--   triggers. Tampoco se borra ni se recrea nada.
--
-- PROPIEDADES
--   - Idempotente: se puede ejecutar N veces sin error ni efecto adicional.
--   - No destructiva: no borra filas, no recrea la tabla, no toca `mkt_runs`.
--   - Conserva RLS, propietario, permisos y triggers existentes.
--   - `page_context` se mantiene (histórico); el importador deja de pedirla en GA4
--     y las filas nuevas la escriben como `(not set)`.
--
-- REQUISITO
--   Postgres 11 o superior (Supabase ≥ 15). En versiones anteriores,
--   `add column ... default` reescribiría la tabla entera.
--
-- EJECUCIÓN (manual, por el propietario; NO la ejecuta el importador)
--   Supabase → SQL Editor → pegar este fichero → Run. Es una sola transacción.
--
-- COMPROBACIÓN POSTERIOR
--   select column_name, data_type, is_nullable, column_default
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'mkt_ga4_events'
--    order by ordinal_position;                       -- form_name, la última
--   select pg_get_constraintdef(oid) from pg_constraint
--    where conrelid = 'public.mkt_ga4_events'::regclass and contype = 'p';
--   select form_name, count(*) from public.mkt_ga4_events group by 1;

begin;

-- 1. Columna -----------------------------------------------------------------
--    `if not exists` + `default`: sobre una base v2.1 sin la columna, todas las
--    filas históricas quedan con `(not set)` sin escribir en ellas.
alter table public.mkt_ga4_events
  add column if not exists form_name text not null default '(not set)';

alter table public.mkt_ga4_events
  alter column form_name set default '(not set)';

-- Si la columna ya existía creada a mano y con nulos, esto falla con un mensaje
-- claro en vez de dejar el contrato a medias. Para resolverlo hay que rellenar
-- los nulos con la migración parada (el trigger lo impide con los runs cerrados):
--   alter table public.mkt_ga4_events disable trigger mkt_open;
--   update public.mkt_ga4_events set form_name = '(not set)' where form_name is null;
--   alter table public.mkt_ga4_events enable trigger mkt_open;
alter table public.mkt_ga4_events
  alter column form_name set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.mkt_ga4_events'::regclass
       and conname = 'mkt_ga4_events_form_name_len'
  ) then
    alter table public.mkt_ga4_events
      add constraint mkt_ga4_events_form_name_len
      check (char_length(form_name) between 1 and 200);
  end if;
end $$;

-- 2. Clave primaria: `form_name` entra para que dos filas iguales salvo el
--    formulario no colisionen. Se recrea solo si aún no la incluye.
do $$
declare
  v_def text;
begin
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conrelid = 'public.mkt_ga4_events'::regclass
     and c.contype = 'p';

  if v_def is null then
    alter table public.mkt_ga4_events
      add primary key (run_id,event_name,page_path,source,medium,campaign_id,
                       campaign_name,event_channel,event_location,page_context,form_name);
  elsif position('form_name' in v_def) = 0 then
    alter table public.mkt_ga4_events drop constraint mkt_ga4_events_pkey;
    alter table public.mkt_ga4_events
      add primary key (run_id,event_name,page_path,source,medium,campaign_id,
                       campaign_name,event_channel,event_location,page_context,form_name);
  end if;
end $$;

-- 3. Vista: `create or replace` es válido porque la columna nueva queda al
--    final, igual que en `f.*`. Los permisos de la vista se conservan.
create or replace view public.mkt_v_ga4_events with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ga4_events f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';

commit;
