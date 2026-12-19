-- Daniela v2.2 | Ejecutar TODO en consulta nueva. Compatible con v2.x.
-- v2.2: mkt_ga4_events incorpora `form_name` (columna + clave primaria) para
--   separar formulario de contacto / llamada gratuita / envíos no atribuidos.
--   Una base que ya tenga v2.1 necesita además `docs/migrations/2026-12-19-form_name.sql`
--   (este fichero no altera tablas existentes: usa `create table if not exists`).
begin;
create table if not exists public.mkt_runs (
 id bigint generated always as identity primary key,
 dataset text not null check (dataset in ('ga4_totals', 'ga4_traffic', 'ga4_landings', 'ga4_pages', 'ga4_events', 'ads_campaigns', 'ads_groups', 'ads_keywords', 'ads_terms', 'ads_actions')),
 account_id text not null check(account_id ~ '^[0-9]+$'),
 day date not null, source_tz text not null,
 currency text check(currency ~ '^[A-Z]{3}$'),
 check(dataset not like 'ads_%' or currency is not null),
 status text not null default 'running' check(status in ('running','success','partial','error')),
 started_at timestamptz not null default now(), finished_at timestamptz,
 row_count bigint check(row_count>=0), error_code text check(error_code ~ '^[A-Z0-9_]{1,60}$'),
 limited boolean not null default false,
 is_current boolean not null default false,
 check(not is_current or status='success'),
 unique(id,dataset)
);
create unique index if not exists mkt_current on public.mkt_runs(dataset,account_id,day) where is_current;
create index if not exists mkt_history on public.mkt_runs(dataset,account_id,day,id desc);
create table if not exists public.mkt_quality (
 account_id text not null, dataset text not null, metric text not null,
 valid_from date not null, valid_to date, quality text not null check(quality in ('legacy','limited','clean')),
 evidence_ref text not null, check(valid_to is null or valid_to>=valid_from),
 primary key(account_id,dataset,metric,valid_from)
);
-- Una cohorte por fecha de primera solicitud, canal y atribuci\u00f3n confirmada.
create table if not exists public.mkt_outcomes (
 cohort_day date not null,
 channel text not null check(channel in ('form','free_call','whatsapp','phone','doctoralia','other')),
 source_group text not null check(source_group in ('google_ads','organic','referral','direct','other','unknown')),
 customer_id text not null default '-', campaign_id text not null default '-', ad_group_id text not null default '-',
 check((customer_id='-' and campaign_id='-' and ad_group_id='-') or
 (source_group='google_ads' and customer_id ~ '^[0-9]+$' and campaign_id ~ '^[0-9]+$' and (ad_group_id='-' or ad_group_id ~ '^[0-9]+$'))),
 requests integer not null check(requests>=0), valid integer, booked integer, attended integer,
 check(valid is null or valid between 0 and requests),
 check(booked is null or (valid is not null and booked between 0 and valid)),
 check(attended is null or (booked is not null and attended between 0 and booked)),
 updated_at timestamptz not null default now(),
 primary key(cohort_day,channel,source_group,customer_id,campaign_id,ad_group_id)
);
alter table public.mkt_quality enable row level security;
revoke all on public.mkt_quality from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_quality to service_role;
alter table public.mkt_outcomes enable row level security;
revoke all on public.mkt_outcomes from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_outcomes to service_role;
alter table public.mkt_runs enable row level security;
revoke all on public.mkt_runs from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_runs to service_role;
grant usage,select on sequence public.mkt_runs_id_seq to service_role;

create table if not exists public.mkt_ga4_totals (
 run_id bigint not null,
 dataset text generated always as ('ga4_totals'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 sessions bigint check(sessions>=0) not null,
 active_users bigint check(active_users>=0) not null,
 new_users bigint check(new_users>=0) not null,
 engaged_sessions bigint check(engaged_sessions>=0) not null,
 views bigint check(views>=0) not null,
 key_events numeric(24,8) not null,
 primary key(run_id)
);
alter table public.mkt_ga4_totals enable row level security;
revoke all on public.mkt_ga4_totals from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ga4_totals to service_role;
create or replace view public.mkt_v_ga4_totals with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ga4_totals f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ga4_totals from public,anon,authenticated;
grant select on public.mkt_v_ga4_totals to service_role;

create table if not exists public.mkt_ga4_traffic (
 run_id bigint not null,
 dataset text generated always as ('ga4_traffic'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 source text check(char_length(source) between 1 and 200) not null,
 medium text check(char_length(medium) between 1 and 200) not null,
 channel_group text check(char_length(channel_group) between 1 and 200) not null,
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 campaign_name text check(char_length(campaign_name) between 1 and 200) not null,
 sessions bigint check(sessions>=0) not null,
 engaged_sessions bigint check(engaged_sessions>=0) not null,
 views bigint check(views>=0) not null,
 key_events numeric(24,8) not null,
 active_users bigint check(active_users>=0) not null,
 new_users bigint check(new_users>=0) not null,
 primary key(run_id,source,medium,channel_group,campaign_id,campaign_name)
);
alter table public.mkt_ga4_traffic enable row level security;
revoke all on public.mkt_ga4_traffic from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ga4_traffic to service_role;
create or replace view public.mkt_v_ga4_traffic with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ga4_traffic f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ga4_traffic from public,anon,authenticated;
grant select on public.mkt_v_ga4_traffic to service_role;

create table if not exists public.mkt_ga4_landings (
 run_id bigint not null,
 dataset text generated always as ('ga4_landings'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 landing_path text check(char_length(landing_path) between 1 and 200) not null,
 channel_group text check(char_length(channel_group) between 1 and 200) not null,
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 sessions bigint check(sessions>=0) not null,
 engaged_sessions bigint check(engaged_sessions>=0) not null,
 key_events numeric(24,8) not null,
 primary key(run_id,landing_path,channel_group,campaign_id)
);
alter table public.mkt_ga4_landings enable row level security;
revoke all on public.mkt_ga4_landings from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ga4_landings to service_role;
create or replace view public.mkt_v_ga4_landings with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ga4_landings f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ga4_landings from public,anon,authenticated;
grant select on public.mkt_v_ga4_landings to service_role;

create table if not exists public.mkt_ga4_pages (
 run_id bigint not null,
 dataset text generated always as ('ga4_pages'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 page_path text check(char_length(page_path) between 1 and 200) not null,
 views bigint check(views>=0) not null,
 active_users bigint check(active_users>=0) not null,
 primary key(run_id,page_path)
);
alter table public.mkt_ga4_pages enable row level security;
revoke all on public.mkt_ga4_pages from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ga4_pages to service_role;
create or replace view public.mkt_v_ga4_pages with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ga4_pages f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ga4_pages from public,anon,authenticated;
grant select on public.mkt_v_ga4_pages to service_role;

create table if not exists public.mkt_ga4_events (
 run_id bigint not null,
 dataset text generated always as ('ga4_events'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 event_name text check(char_length(event_name) between 1 and 200) not null,
 page_path text check(char_length(page_path) between 1 and 200) not null,
 source text check(char_length(source) between 1 and 200) not null,
 medium text check(char_length(medium) between 1 and 200) not null,
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 campaign_name text check(char_length(campaign_name) between 1 and 200) not null,
 event_channel text check(char_length(event_channel) between 1 and 200) not null,
 event_location text check(char_length(event_location) between 1 and 200) not null,
 page_context text check(char_length(page_context) between 1 and 200) not null,
 event_count bigint check(event_count>=0) not null,
 total_users bigint check(total_users>=0) not null,
 key_events numeric(24,8) not null,
 -- v2.2: `form_name` va al final a propósito: `alter table ... add column` la
 -- deja al final, así la vista `mkt_v_ga4_events` (`f.*`) la recibe también al
 -- final y `create or replace view` funciona igual en base nueva y migrada.
 -- Histórico: `(not set)`; nunca se reasigna al formulario de contacto.
 form_name text check(char_length(form_name) between 1 and 200) not null default '(not set)',
 primary key(run_id,event_name,page_path,source,medium,campaign_id,campaign_name,event_channel,event_location,page_context,form_name)
);
alter table public.mkt_ga4_events enable row level security;
revoke all on public.mkt_ga4_events from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ga4_events to service_role;
create or replace view public.mkt_v_ga4_events with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ga4_events f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ga4_events from public,anon,authenticated;
grant select on public.mkt_v_ga4_events to service_role;

create table if not exists public.mkt_ads_campaigns (
 run_id bigint not null,
 dataset text generated always as ('ads_campaigns'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 campaign_name text check(char_length(campaign_name) between 1 and 200) not null,
 campaign_type text check(char_length(campaign_type) between 1 and 200) not null,
 observed_status text check(char_length(observed_status) between 1 and 200) not null,
 impressions bigint check(impressions>=0) not null,
 clicks bigint check(clicks>=0) not null,
 cost_micros bigint check(cost_micros>=0) not null,
 conversions numeric(24,8) not null,
 all_conversions numeric(24,8) not null,
 conversion_value numeric(24,8) not null,
 primary key(run_id,campaign_id)
);
alter table public.mkt_ads_campaigns enable row level security;
revoke all on public.mkt_ads_campaigns from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ads_campaigns to service_role;
create or replace view public.mkt_v_ads_campaigns with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ads_campaigns f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ads_campaigns from public,anon,authenticated;
grant select on public.mkt_v_ads_campaigns to service_role;

create table if not exists public.mkt_ads_groups (
 run_id bigint not null,
 dataset text generated always as ('ads_groups'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 ad_group_id text check(char_length(ad_group_id) between 1 and 200) not null,
 ad_group_name text check(char_length(ad_group_name) between 1 and 200) not null,
 observed_status text check(char_length(observed_status) between 1 and 200) not null,
 impressions bigint check(impressions>=0) not null,
 clicks bigint check(clicks>=0) not null,
 cost_micros bigint check(cost_micros>=0) not null,
 conversions numeric(24,8) not null,
 all_conversions numeric(24,8) not null,
 conversion_value numeric(24,8) not null,
 primary key(run_id,campaign_id,ad_group_id)
);
alter table public.mkt_ads_groups enable row level security;
revoke all on public.mkt_ads_groups from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ads_groups to service_role;
create or replace view public.mkt_v_ads_groups with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ads_groups f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ads_groups from public,anon,authenticated;
grant select on public.mkt_v_ads_groups to service_role;

create table if not exists public.mkt_ads_keywords (
 run_id bigint not null,
 dataset text generated always as ('ads_keywords'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 ad_group_id text check(char_length(ad_group_id) between 1 and 200) not null,
 criterion_id text check(char_length(criterion_id) between 1 and 200) not null,
 keyword_text text check(char_length(keyword_text) between 1 and 200) not null,
 match_type text check(char_length(match_type) between 1 and 200) not null,
 impressions bigint check(impressions>=0) not null,
 clicks bigint check(clicks>=0) not null,
 cost_micros bigint check(cost_micros>=0) not null,
 conversions numeric(24,8) not null,
 all_conversions numeric(24,8) not null,
 primary key(run_id,campaign_id,ad_group_id,criterion_id)
);
alter table public.mkt_ads_keywords enable row level security;
revoke all on public.mkt_ads_keywords from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ads_keywords to service_role;
create or replace view public.mkt_v_ads_keywords with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ads_keywords f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ads_keywords from public,anon,authenticated;
grant select on public.mkt_v_ads_keywords to service_role;

create table if not exists public.mkt_ads_terms (
 run_id bigint not null,
 dataset text generated always as ('ads_terms'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 ad_group_id text check(char_length(ad_group_id) between 1 and 200) not null,
 term_category text check(term_category in ('brand','local','informational','commercial','other')) not null,
 impressions bigint check(impressions>=0) not null,
 clicks bigint check(clicks>=0) not null,
 cost_micros bigint check(cost_micros>=0) not null,
 conversions numeric(24,8) not null,
 all_conversions numeric(24,8) not null,
 primary key(run_id,campaign_id,ad_group_id,term_category)
);
alter table public.mkt_ads_terms enable row level security;
revoke all on public.mkt_ads_terms from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ads_terms to service_role;
create or replace view public.mkt_v_ads_terms with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ads_terms f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ads_terms from public,anon,authenticated;
grant select on public.mkt_v_ads_terms to service_role;

create table if not exists public.mkt_ads_actions (
 run_id bigint not null,
 dataset text generated always as ('ads_actions'::text) stored,
 foreign key(run_id,dataset) references public.mkt_runs(id,dataset),
 campaign_id text check(char_length(campaign_id) between 1 and 200) not null,
 action_resource text check(char_length(action_resource) between 1 and 200) not null,
 action_name text check(char_length(action_name) between 1 and 200) not null,
 action_category text check(char_length(action_category) between 1 and 200) not null,
 conversions numeric(24,8) not null,
 all_conversions numeric(24,8) not null,
 conversion_value numeric(24,8) not null,
 all_conversion_value numeric(24,8) not null,
 primary key(run_id,campaign_id,action_resource)
);
alter table public.mkt_ads_actions enable row level security;
revoke all on public.mkt_ads_actions from public, anon, authenticated, service_role;
grant select, insert, update on public.mkt_ads_actions to service_role;
create or replace view public.mkt_v_ads_actions with (security_invoker=true) as
 select r.day,r.account_id,r.currency,r.limited,r.finished_at,f.*
 from public.mkt_ads_actions f join public.mkt_runs r on r.id=f.run_id
 where r.is_current and r.status='success';
revoke all on public.mkt_v_ads_actions from public,anon,authenticated;
grant select on public.mkt_v_ads_actions to service_role;

-- Impide modificar lotes cerrados, incluso durante una publicaci\u00f3n concurrente.
create or replace function public.mkt_check_open() returns trigger language plpgsql
security invoker set search_path='' as '
begin
 if tg_op=''UPDATE'' and old.run_id<>new.run_id then raise exception ''RUN_CHANGED''; end if;
 perform 1 from public.mkt_runs where id=new.run_id and status=''running'' for share;
 if not found then raise exception ''RUN_CLOSED''; end if;
 return new;
end;
';
revoke all on function public.mkt_check_open() from public,anon,authenticated;
grant execute on function public.mkt_check_open() to service_role;
create or replace trigger mkt_open before insert or update on public.mkt_ga4_totals for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ga4_traffic for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ga4_landings for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ga4_pages for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ga4_events for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ads_campaigns for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ads_groups for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ads_keywords for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ads_terms for each row execute function public.mkt_check_open();
create or replace trigger mkt_open before insert or update on public.mkt_ads_actions for each row execute function public.mkt_check_open();

-- Publicar solo tras descargar todas las p\u00e1ginas y comprobar totales.
create or replace function public.mkt_publish(p_run bigint,p_expected bigint,p_limited boolean default false)
returns void language plpgsql security invoker set search_path='' as '
declare r public.mkt_runs%rowtype; n bigint;
begin
 select * into strict r from public.mkt_runs where id=p_run for update;
 if r.status <> ''running'' then raise exception ''RUN_CLOSED''; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(r.dataset||'':''||r.account_id||'':''||r.day::text,0));
 if exists(select from public.mkt_runs where dataset=r.dataset and account_id=r.account_id and day=r.day and is_current and id>r.id)
 then raise exception ''STALE_RUN''; end if;
 execute format(''select count(*) from public.%I where run_id=$1'',''mkt_''||r.dataset) into n using r.id;
 if n is distinct from p_expected then raise exception ''ROW_COUNT_MISMATCH''; end if;
 if n=0 and exists(select from public.mkt_runs where dataset=r.dataset and account_id=r.account_id and day=r.day and is_current and row_count>0)
 then raise exception ''REVIEW_EMPTY''; end if;
 update public.mkt_runs set is_current=false where dataset=r.dataset and account_id=r.account_id and day=r.day and is_current;
 update public.mkt_runs set is_current=true,status=''success'',finished_at=clock_timestamp(),row_count=n,limited=p_limited where id=r.id;
end;
';
revoke all on function public.mkt_publish(bigint,bigint,boolean) from public,anon,authenticated;
grant execute on function public.mkt_publish(bigint,bigint,boolean) to service_role;
commit;
-- Resultado previsto: 13 tablas con RLS y sin lectura de cliente.
select (select count(*) from pg_trigger where tgfoid='public.mkt_check_open()'::regprocedure and not tgisinternal) as triggers_ok,
relname,relrowsecurity,has_table_privilege('anon',oid,'select') as anon_read,
has_table_privilege('authenticated',oid,'select') as user_read
from pg_class where relnamespace='public'::regnamespace and relkind='r' and left(relname,4)='mkt_' order by 1;
