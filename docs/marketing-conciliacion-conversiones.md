# Conciliación de conversiones · GA4 ↔ GTM ↔ Supabase (1.6.14-B)

Alcance: `lib/marketing/conversions.ts`, `lib/marketing/google/ga4.ts`,
`lib/marketing/schedule.ts`, `app/api/cron/marketing-sync/route.ts`, sus pruebas y
esta documentación. **No** toca páginas públicas, formularios, GTM, Google Ads,
consentimiento, esquema de Supabase ni producción.

Objetivo de negocio: **aumentar solicitudes de sesión**. Conversiones
principales: `click_whatsapp` y **envío correcto del formulario de contacto**.
La llamada gratuita se mide aparte.

## 1. Resumen

| # | Hallazgo | Efecto |
| --- | --- | --- |
| 1 | `form_submit` no estaba en `ALLOWED_EVENTS` | La importación de GA4 descartaba **todos** los envíos de formulario: Supabase tenía 0 donde GA4 tenía 4 |
| 2 | `lead_form_success` / `free_call_form_success` son nombres del **dataLayer**, no de GA4 | Se importaban como eventos «observados» y siempre venían vacíos |
| 3 | Los «18 formularios» del informe histórico eran `click_contact_form` + `open_free_call_form` + `free_call_form_submit_attempt` | No son envíos: mezclan clics y un intento. No se pueden comparar con `form_submit` |
| 4 | La ruta del schedule **sí** es alcanzable (es una ruta de Next) y las cabeceras CloudEvent se validan en forma, no en firma | Se añade puerta de entorno: solo `VERCEL_ENV=production` escribe |
| 5 | Si un dataset fallaba, el schedule respondía **200** | Un fallo silencioso. Ahora responde 500 (`partial` o `failed`) |

## 2. El contrato real, extremo a extremo

| Paso | Qué ocurre | Nombre implicado |
| --- | --- | --- |
| Frontend | Tras HTTP 2xx del formulario, `ContactRequestForm` empuja `lead_form_success` al `dataLayer` | `lead_form_success` |
| Frontend | Tras HTTP 2xx del formulario de llamada gratuita, `FreeCallRequestForm` empuja `free_call_form_success` | `free_call_form_success` |
| GTM | Activador «Formularios — éxito» con regex `^(lead_form_success\|free_call_form_success)$` | — |
| GTM | Etiqueta GA4 `GA4 — form_submit` envía **un solo evento** con `form_name = {{Event}}` | `form_submit` (+ `form_name`) |
| GA4 | Registra el evento con el nombre de la etiqueta | **`form_submit`** |
| Importador | Lee `eventName` de la Data API y filtra por `ALLOWED_EVENTS` | `form_submit` |
| Supabase | `mkt_ga4_events.event_name` | `form_submit` |

Fuente: `app/components/ContactRequestForm.tsx`, `app/components/FreeCallRequestForm.tsx`,
`docs/gtm-form-submit.md`. **Un envío = un evento `form_submit`.**

El clic de WhatsApp no pasa por GTM: `data-event="click_whatsapp"` en el markup y
un activador de clic en el contenedor → GA4 `click_whatsapp`. Es un **clic**, no
un envío.

## 3. Qué cuenta cada evento (y qué no)

| Evento | Qué es | ¿Conversión? |
| --- | --- | --- |
| `click_whatsapp` | Clic en un botón de WhatsApp | **Sí** (principal) |
| `form_submit` | Envío correcto de formulario (contacto o llamada gratuita) | **Sí** (principal el de contacto) |
| `click_contact_form` | Clic en un CTA interno que baja a la sección de contacto | No: es navegación |
| `open_free_call_form` | Apertura del modal de llamada gratuita | No: es intención |
| `free_call_form_submit_attempt` | Intento de envío (puede fallar) | No |
| `form_submit_attempt` / `form_validation_error` / `form_submit_error` | Fricción | No (diagnóstico) |
| `click_free_call`, `click_prices`, `click_treatment_card`… | Interacción | No |

## 4. Recuento conciliado y deduplicación

`countConversions()` (`lib/marketing/conversions.ts`) es la única fuente de
verdad. Reglas:

1. `form_submit` es el nombre observado. Los nombres del `dataLayer` son **alias**
   y solo se usan si `form_submit` no tiene filas.
2. Si aparecen los dos (por ejemplo, si GTM deja de renombrar), los alias se
   **ignoran** y se informan en `ignoredAliases`: sumarlos duplicaría la conversión.
3. Cada envío entra en **un solo grupo**, con el invariante
   `contactForm + freeCall === formRequests` (probado para seis escenarios).
4. `primary = whatsapp + formRequests`; nunca se suma dos veces ni se mezcla un
   clic con un envío.

### Números del 20-nov al 17-dic (GA4)

| Conversión | GA4 | Conciliado | Nota |
| --- | ---: | ---: | --- |
| WhatsApp | 19 | 19 | conversión principal |
| Envíos de formulario | 4 | 4 | `form_submit` |
| → de ellos, contacto | — | 4 | sin `form_name` no se separa (ver §5) |
| → de ellos, llamada gratuita | — | 0 | incluida en el total |
| **Total principal** | — | **23** | 19 WhatsApp + 4 formularios |
| `click_contact_form` | 8 | — | clic en CTA, **no** conversión |

En Supabase, antes del arreglo: `form_submit` = **0 filas** (no estaba en
`ALLOWED_EVENTS`). Después: 4 filas, conciliadas 1:1 con GA4
(`tests/marketing/conversions-e2e.test.ts`).

## 5. Límite conocido: contacto vs llamada gratuita

GA4 recibe un único `form_submit`; el formulario se distingue solo por el
parámetro `form_name`. Para leerlo como dimensión hace falta:

- registrar en GA4 una dimensión personalizada de ámbito de evento
  `form_name` (Admin → Definiciones personalizadas), y
- pedirla como `customEvent:form_name` en el informe.

Pero el informe ya usa **9 dimensiones** (el máximo de GA4: 6 base + 3 de
contexto), así que habría que **quitar** una dimensión de contexto
(`channel`, `location` o `page_context`) para meterla, o mover el cruce a un
informe aparte. Mientras tanto, el recuento es honesto: todos los envíos van a
«contacto» y se marcan como `unattributedForms`. **Recomendación**: medir la
llamada gratuita aparte por otra vía (Acciones de conversión de Ads o un evento
dedicado) antes de sacrificar una dimensión de contexto.

## 6. Los «18 formularios» del informe histórico

`docs/marketing-historico-mayo-diciembre-2026.md` calculaba:

```
click_contact_form (10) + open_free_call_form (7) + free_call_form_submit_attempt (1) = 18
```

Es un **proxy del embudo**: un clic en el CTA, una apertura de modal y un
intento. Ninguno es un envío correcto y el clic más la apertura pueden ser la
misma persona. La conversión de formulario real de aquel periodo es
`form_submit`, que entonces **no se importaba** (0 filas en Supabase). Por eso el
18 no debe usarse como referencia de conversiones: `legacyFormProxy()` lo
recalcula y lo etiqueta como proxy.

## 7. Comparación de solo lectura

### 7.1 En Supabase (producción, solo lectura)

```sql
-- Eventos de los días afectados, con el nombre tal y como lo ve GA4.
select r.day, e.event_name, sum(e.event_count) as eventos
from public.mkt_v_ga4_events e
join public.mkt_runs r on r.id = e.run_id
where r.day between '2026-11-20' and '2026-12-17'
group by 1, 2
order by 1, 2;

-- Conversiones principales (regla de deduplicación de §4).
select
  coalesce(sum(event_count) filter (where event_name = 'click_whatsapp'), 0) as whatsapp,
  coalesce(sum(event_count) filter (where event_name = 'form_submit'), 0)  as formularios
from public.mkt_v_ga4_events e
join public.mkt_runs r on r.id = e.run_id
where r.day between '2026-11-20' and '2026-12-17';

-- Días sin importación (huecos que justifican un reprocesado).
select d::date
from generate_series('2026-11-20'::date, '2026-12-17'::date, interval '1 day') d
where not exists (
  select 1 from public.mkt_runs r
  where r.dataset = 'ga4_events' and r.day = d::date and r.is_current and r.status = 'success'
);
```

El usuario de servicio solo tiene `select` sobre las vistas `mkt_v_*`; estas
consultas no escriben nada.

### 7.2 En GA4 (solo lectura)

Informe → Eventos, del 20-nov al 17-dic, filtrado por los nombres de §3. O con
la Data API (`runReport`), que es lo que hace el importador:

- `dimensions: [eventName]`, `metrics: [eventCount]`,
  `dimensionFilter: eventName in (click_whatsapp, form_submit, click_contact_form, …)`.

No se ha ejecutado ninguna consulta real en esta sesión: **no hay credenciales de
Google ni de Supabase en el entorno de trabajo** (solo `.env.example`). Los
números de GA4 son los que aportó el negocio y los de Supabase se han comparado
por simulación.

### 7.3 Simulación ejecutada

`tests/marketing/conversions-e2e.test.ts` aplica el contrato real en PGlite,
importa las filas que devolvería GA4 y compara:

```
GA4 simulado:  click_whatsapp 19 · click_contact_form 8 · form_submit 4
Supabase:      19 · 8 · 4            → conciliado: 19 + 4 = 23, sin duplicar
```

Además comprueba que reprocesar el mismo día deja **una sola versión vigente** y
sigue dando 23.

## 8. Reprocesado selectivo — PREPARADO, NO EJECUTADO

Días afectados: **2026-11-20 → 2026-12-17** (GA4 `ga4_events`). El cron diario
solo relee 3 días, así que este tramo no se recupera solo.

```bash
# 1. Simulación: lee GA4 y valida, sin escribir. Requiere credenciales en el entorno.
npm run marketing:backfill -- \
  --source=ga4 --from=2026-11-20 --to=2026-12-17 \
  --dataset=ga4_events --dry-run --summary

# 2. Comprobar en la salida que aparece form_submit con 4 en el total y que
#    el desglose por event_name cuadra con GA4.

# 3. Escritura real: día a día, de más antiguo a más nuevo.
npm run marketing:backfill -- \
  --source=ga4 --from=2026-11-20 --to=2026-12-17 \
  --dataset=ga4_events --concurrency=1

# 4. Verificación posterior (consulta de §7.1).
```

Notas de seguridad:

- Es idempotente por `(dataset, cuenta, día)`: crea una versión nueva, publica con
  `mkt_publish` y deja la anterior como `superseded`. Repetirlo no duplica filas.
- `--dataset=ga4_events` limita el reprocesado a los eventos: no vuelve a tocar
  tráfico, landings, páginas ni Ads.
- `--concurrency=1` evita picos de cuota en la Data API durante 28 días seguidos.
- No se ejecuta aquí: sin credenciales, `--dry-run` fallaría en `CONFIG_MISSING`
  y una ejecución real escribiría en producción, que está fuera de alcance.

## 9. Estado del schedule cuando un resumen falla

`scheduleOutcome()` (`lib/marketing/schedule.ts`) traduce el resultado a la
respuesta HTTP:

| Situación | `status` de la respuesta | HTTP | En `mkt_runs` |
| --- | --- | --- | --- |
| Todo correcto | `ok` | 200 | `success` |
| Falla una tanda (p. ej. GA4 sí, Ads no) | `partial` | **500** | `partial` / `error` en el dataset afectado; el resto `success` |
| Fallan todas | `failed` | **500** | `error` / `partial` |
| Excepción (config, red, cuota) | `failed` + `code` | **500** | lo que ya hubiera escrito; sin escritura si falló antes |
| Sin datasets procesados | `failed` | **500** | nada |

Antes devolvía **200** en todos los casos (el `handleSchedule` del SDK ignora lo
que devuelve el handler), así que un fallo parcial solo se veía entrando en la
base. Ahora Vercel marca la ejecución como fallida y se puede alertar; repetir es
seguro por la idempotencia.

## 10. Preview no puede escribir

`evaluateScheduleGate()` exige `VERCEL_ENV=production`. En preview, desarrollo o
sin variable: **403** antes de crear el runtime, aunque estén cargadas todas las
credenciales (`tests/marketing/schedule.test.ts`). El parseo CloudEvent (400)
sigue ahí como segunda capa, pero no se usa como frontera de seguridad: valida
forma, no firma.

## 11. Qué queda pendiente (fuera de alcance)

1. Desplegar y comprobar que el primer `form_submit` aparece en `mkt_ga4_events`.
2. Ejecutar el reprocesado de §8 (requiere credenciales y autorización explícita).
3. Decidir si se registra `form_name` como dimensión de GA4 (§5) o se mide la
   llamada gratuita por otra vía.
4. Actualizar el informe histórico para que no use «18 formularios» como
   conversión (es local, fuera de Git).
