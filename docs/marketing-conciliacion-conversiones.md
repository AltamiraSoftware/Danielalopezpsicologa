# Conciliación de conversiones · GA4 ↔ GTM ↔ Supabase (1.6.14-B/C)

Alcance: `lib/marketing/conversions.ts`, `lib/marketing/report.ts`,
`lib/marketing/google/ga4.ts`, `lib/marketing/doctor.ts`, `lib/marketing/schedule.ts`,
`app/api/cron/marketing-sync/route.ts`, los scripts `marketing:doctor`,
`marketing:backfill` y `marketing:report`, sus pruebas y esta documentación.
**No** toca páginas públicas, formularios, GTM, Google Ads, consentimiento ni el
esquema de Supabase.

Objetivo de negocio: **aumentar solicitudes de sesión**. Conversiones
principales: `click_whatsapp` y el envío correcto de un formulario. La llamada
gratuita se mide aparte.

## 1. Resumen

| # | Hallazgo | Efecto |
| --- | --- | --- |
| 1 | `form_submit` no estaba en `ALLOWED_EVENTS` | La importación descartaba **todos** los envíos: Supabase tenía 0 donde GA4 tenía 4 |
| 2 | `lead_form_success` / `free_call_form_success` son nombres del **dataLayer**, no de GA4 | Se importaban como eventos «observados» y siempre venían vacíos |
| 3 | Los «18 formularios» del informe histórico eran `click_contact_form` + `open_free_call_form` + `free_call_form_submit_attempt` | No son envíos: mezclan clics y un intento |
| 4 | La ruta del schedule **sí** es alcanzable y las cabeceras CloudEvent se validan en forma, no en firma | La frontera real es la puerta de entorno (`VERCEL_ENV=production`) |
| 5 | Si un dataset fallaba, el schedule respondía **200** | Fallo silencioso; ahora responde 500 (`partial` o `failed`) |
| 6 | `customEvent:form_name` **no está registrada** en GA4 | Todo envío se guarda como `unattributedForms`; el histórico no se reasigna |

## 2. El contrato real, extremo a extremo

| Paso | Qué ocurre | Nombre implicado |
| --- | --- | --- |
| Frontend | Tras HTTP 2xx, `ContactRequestForm` empuja `lead_form_success` al `dataLayer` | `lead_form_success` |
| Frontend | Tras HTTP 2xx, `FreeCallRequestForm` empuja `free_call_form_success` | `free_call_form_success` |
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
| `form_submit` | Envío correcto de formulario (contacto o llamada gratuita) | **Sí** (principal) |
| `click_contact_form` | Clic en un CTA interno que baja a la sección de contacto | No: es navegación |
| `open_free_call_form` | Apertura del modal de llamada gratuita | No: es intención |
| `free_call_form_submit_attempt` | Intento de envío (puede fallar) | No |
| `form_submit_attempt` / `form_validation_error` / `form_submit_error` | Fricción | No (diagnóstico) |
| `click_free_call`, `click_prices`, `click_instagram`, `click_treatment_card`… | Interacción | No |
| `page_view` | Visita | No |

## 4. Recuento conciliado y deduplicación

`countConversions()` (`lib/marketing/conversions.ts`) es la única fuente de
verdad. Reglas:

1. `form_submit` es el nombre observado. Los nombres del `dataLayer` son **alias**
   y solo se usan si `form_submit` no tiene filas.
2. Si aparecen los dos, los alias se **ignoran** y se informan en
   `ignoredAliases`: sumarlos duplicaría la conversión.
3. Cada envío entra en **un solo grupo**, con el invariante
   `contactForm + freeCall + unattributedForms === formRequests`.
4. `primaryConversions = whatsapp + formRequests`; nunca se suma dos veces ni se
   mezcla un clic con un envío.
5. Un envío **sin** `form_name` no se atribuye a ningún formulario: queda en
   `unattributedForms`. Pasarlo a `contactForm` sería inventar atribución sobre el
   histórico.

### Números del 20-nov al 17-dic (leídos de GA4 y de Supabase)

| Concepto | GA4 | Supabase | Nota |
| --- | ---: | ---: | --- |
| `click_whatsapp` | 19 | 19 | conversión principal |
| `form_submit` | 4 | 4 | conversión principal |
| → contacto | — | 0 | sin `form_name` no se puede afirmar |
| → llamada gratuita | — | 0 | ídem |
| → no atribuidos | — | 4 | `unattributedForms` |
| **Total principal** | — | **23** | 19 WhatsApp + 4 envíos |
| `click_contact_form` | 8 | 8 | clic en CTA, **no** conversión |
| `open_free_call_form` | 2 | 2 | apertura, **no** conversión |
| `free_call_form_submit_attempt` | 1 | 1 | intento, **no** conversión |
| `click_prices` | 9 | 9 | interacción, **no** conversión |

## 5. Límite conocido: contacto vs llamada gratuita

`customEvent:form_name` **no está registrada** en la propiedad (comprobado en los
metadatos de la Data API: 378 dimensiones, `customEvent:channel`,
`customEvent:location` y `customEvent:page_context` sí, `customEvent:form_name`
no). Consecuencias y decisión:

1. **GA4**: el informe de eventos de `ga4_events` ya usa las 9 dimensiones máximas
   (6 base + 3 de contexto). Meter `form_name` obliga a **quitar** una de
   contexto (`channel`, `location` o `page_context`); las tres se guardan y se
   agregan en la vista, así que el desglose del dashboard dejaría de tener una.
2. **Supabase**: `mkt_ga4_events` no tiene columna para el formulario y su clave
   primaria no lo incluye. Guardarlo exige **migración de contrato** (columna +
   PK), y en esta tarea las migraciones están prohibidas.
3. **Decisión**: no se toca ni el informe ni el contrato. Mientras
   `form_name` no exista, **todo envío se guarda como `unattributedForms`** y el
   total de envíos (`formRequests`) sigue siendo correcto; solo se pierde el
   desglose contacto/llamada.
4. **Cuando el propietario la registre**, el siguiente paso no es automático:
   hay que (a) elegir qué dimensión de contexto se sacrifica,
   (b) añadir la columna y la PK en el contrato, y (c) pasar los envíos nuevos por
   `form_name`. El clasificador (`countConversions`) ya está preparado: si las
   filas traen `form_name`, reparte `lead_form_success → contactForm` y
   `free_call_form_success → freeCall` sin tocar el histórico.

5. **`form_name` no se puede añadir al plan solo por comodidad**: como la clave
   primaria de `mkt_ga4_events` no lo incluye, dos filas que solo difieran en el
   formulario colisionarían al insertar y una de las dos se perdería. Pedir la
   dimensión sin migrar el contrato **empeora** el dato: no se hace.

### Qué dimensión se sacrificaría (análisis medido, no ejecutado)

Medición del 2026-12-19 sobre las 21 filas vigentes del periodo (56 eventos):

| Dimensión | Valores en el periodo | ¿La envía la web? |
| --- | --- | --- |
| `customEvent:channel` | `(not set)` 56/56 | **sí**: `AnalyticsEvents.tsx`, `ContactRequestForm.tsx`, `FreeCallRequestForm.tsx` |
| `customEvent:location` | `(not set)` 56/56 | **sí**: los mismos tres componentes |
| `customEvent:page_context` | `(not set)` 56/56 | **no**: ningún componente ni tag lo envía |

Las tres llegan vacías al histórico porque GTM empezó a enviarlas después de los
hechos (§ de carencia de medición del informe histórico), así que ese 100 %
`(not set)` **no** decide por sí solo. Lo que sí decide es el origen: `channel` y
`location` se emiten desde los formularios y los CTA, mientras que
`page_context` no lo emite nadie.

**Decisión propuesta**: sacrificar `customEvent:page_context` cuando
`form_name` esté registrada y se apruebe la migración. Orden a seguir en 1.6.15:

1. `customEvent:form_name` registrada (propietario) → comprobar en el doctor.
2. Migración del contrato: columna `form_name text not null default ''` **antes**
   de las columnas de contexto y dentro de la clave primaria.
3. Cambiar `EVENT_CONTEXT_DIMENSIONS` por `EVENT_FORM_NAME_DIMENSION` + las otras
   dos, sin pasar de 9.
4. Reprocesar el periodo solo si se acepta que los envíos anteriores siguen
   `unattributedForms` (la dimensión no tiene retroactividad).

## 6. Los «18 formularios» del informe histórico

`docs/marketing-historico-mayo-diciembre-2026.md` calculaba:

```
click_contact_form (10) + open_free_call_form (7) + free_call_form_submit_attempt (1) = 18
```

Es un **proxy del embudo**: un clic en el CTA, una apertura de modal y un
intento. Ninguno es un envío correcto y el clic más la apertura pueden ser la
misma persona. La conversión real de aquel periodo es `form_submit`, que entonces
**no se importaba**. `legacyFormProxy()` lo recalcula y lo etiqueta como proxy.

## 7. Comparación de solo lectura

### 7.1 En Supabase

```sql
-- Eventos del periodo, con el nombre tal y como lo ve GA4.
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

### 7.2 En GA4

Informe → Eventos, del 20-nov al 17-dic, filtrado por los nombres de §3. O con la
Data API (`runReport`), que es lo que hace el importador:

```ts
{ dimensions: ['eventName'], metrics: ['eventCount'], from: '2026-11-20', to: '2026-12-17' }
```

### 7.3 Ejecutado el 2026-12-19 (lectura real)

GA4 y Supabase dan **exactamente** lo mismo tras el reprocesado de §8: 21 filas,
56 eventos, 8 días con datos. El detalle está en §8.3.

## 8. Reprocesado selectivo — EJECUTADO

Periodo: **2026-11-20 → 2026-12-17**, solo `dataset=ga4_events`, concurrencia 1.
No se tocó ningún otro dataset, no se usó `--force`, no se borró nada.

```bash
# 1. Simulación (leer GA4, validar, no escribir)
npm run marketing:backfill -- --source=ga4 --from=2026-11-20 --to=2026-12-17 \
  --dataset=ga4_events --concurrency=1 --dry-run --summary

# 2. Escritura real
npm run marketing:backfill -- --source=ga4 --from=2026-11-20 --to=2026-12-17 \
  --dataset=ga4_events --concurrency=1

# 3. Informe del periodo
npm run marketing:report -- --from=2026-11-20 --to=2026-12-17
```

### 8.1 Simulación

```
28 días × 1 dataset = 28 tareas · éxito 0 · simulación 28 · errores 0 · filas 21
ga4_events: 21 filas  event_count=56  total_users=24  key_events=30
  click_whatsapp 19 · click_prices 9 · click_contact_form 8 · click_free_call 6
  click_instagram 6 · form_submit 4 · open_free_call_form 2 · click_doctoralia 1
  free_call_form_submit_attempt 1
```

Coincide con GA4 al evento: `click_whatsapp = 19`, `form_submit = 4`.

### 8.2 Escritura real

```
28 días × 1 dataset = 28 tareas · éxito 28 · omitidos 0 · vacíos 0 · errores 0 · filas 21
```

### 8.3 Verificación posterior

| Comprobación | Resultado |
| --- | --- |
| Versiones vigentes por día | **28 runs vigentes en 28 días**, ninguno duplicado, todos `success` |
| Runs anteriores | **29** pasan a `is_current = false` (siguen en la tabla con su `superseded`) |
| Vistas `mkt_v_*` | **21 filas, 21 claves distintas**: la vista no acumula importaciones |
| `click_whatsapp` histórico | 19 (antes 19: ya estaba, se reescribió igual) |
| `form_submit` histórico | **0 → 4** (antes no se importaba nada) |
| `primaryConversions` | **23** = 19 + 4 |
| Embudo fuera del total | `click_contact_form` 8 + `open_free_call_form` 2 + `attempt` 1 = 11, **no** suman |
| Días con datos | 8 de 28 (los demás no tuvieron eventos: no es un fallo) |

Antes del reprocesado la vista tenía 18 filas y 52 eventos con `form_submit = 0`;
después, 21 filas y 56 eventos con `form_submit = 4`. Las 4 filas de formulario
son lo único nuevo.

## 9. Informe de solo lectura para el dashboard (1.6.15)

`lib/marketing/report.ts` (puro, sin escritura) y `npm run marketing:report`
(CLI de solo lectura sobre las vistas):

```json
{
  "traffic": { "sessions": 90, "activeUsers": 74, "views": 125 },
  "conversions": {
    "whatsapp": 19, "contactForm": 0, "freeCall": 0,
    "unattributedForms": 4, "formRequests": 4, "primaryConversions": 23
  },
  "ads": { "impressions": 24789, "clicks": 1050, "costMicros": 44880000, "costEUR": 44.88, "currency": "EUR" },
  "derived": {
    "whatsappRate": 0.2111, "formRate": 0.0444,
    "primaryConversionRate": 0.2556, "costPerPrimaryConversion": 1.9513
  }
}
```

Reglas del informe:

- Las tasas son fracciones sobre **sesiones**; sin sesiones son `null`, no 0.
- `costPerPrimaryConversion` solo se calcula con inversión **y** conversiones
  reales; si falta cualquiera de las dos es `null` (un 0 se leería como «gratis»).
- Las **conversiones de Google Ads no se usan**: su seguimiento arrastra
  conversiones históricas contaminadas. El coste se divide entre las conversiones
  de GA4.
- Si el rango mezcla divisas, el coste agregado se marca (`mixedCurrency`) y no se
  calcula coste por conversión.

## 10. Estado del schedule cuando un resumen falla

`scheduleOutcome()` (`lib/marketing/schedule.ts`) traduce el resultado a la
respuesta HTTP:

| Situación | `status` de la respuesta | HTTP | En `mkt_runs` |
| --- | --- | --- | --- |
| Todo correcto | `ok` | 200 | `success` |
| Falla una tanda (p. ej. GA4 sí, Ads no) | `partial` | **500** | `partial` / `error` en el dataset afectado; el resto `success` |
| Fallan todas | `failed` | **500** | `error` / `partial` |
| Excepción (config, red, cuota) | `failed` + `code` | **500** | lo que ya hubiera escrito; sin escritura si falló antes |
| Sin datasets procesados | `failed` | **500** | nada |

## 11. Preview no puede escribir

`evaluateScheduleGate()` exige `VERCEL_ENV=production`. En preview, desarrollo o
sin variable: **403** antes de crear el runtime, aunque estén cargadas todas las
credenciales (`tests/marketing/schedule.test.ts`). El parseo CloudEvent (400) es
una segunda capa: valida forma, no firma.

## 12. Qué queda pendiente para 1.6.15

1. **Registrar `customEvent:form_name` en GA4** (lo hace el propietario) y ejecutar
   la migración del contrato (§13). Sin el registro, `contactForm` y `freeCall`
   seguirán en 0 y todo envío quedará en `unattributedForms`.
2. **Construir el dashboard** sobre `readPeriodReport`; el servicio ya devuelve
   tráfico, conversiones, inversión y tasas.
3. **Medir la llamada gratuita** por otra vía mientras no haya `form_name`
   (evento dedicado o acción de conversión), sin sacrificar dimensiones.
4. **Actualizar el informe histórico** para que no use «18 formularios» como
   conversión (es local, fuera de Git).
5. Vigilar el primer run del schedule en producción (`15 4 * * *` UTC) y que
   `form_submit` siga entrando con el cron de 3 días.

## 13. Contrato v2.2: `form_name`

El 19-12-2026 el contrato pasa de v2.1 a **v2.2**: `public.mkt_ga4_events`
incorpora `form_name` (`text not null default '(not set)'`, al final de la tabla)
y la columna entra en la clave primaria:

```
(run_id, event_name, page_path, source, medium, campaign_id, campaign_name,
 event_channel, event_location, page_context, form_name)
```

**Por qué en la clave.** Dentro de un mismo run y día, dos `form_submit` pueden
diferir solo en el formulario. Sin `form_name` en la PK, la segunda fila choca
con la primera y una de las dos conversiones desaparece. Pedir la dimensión a
GA4 sin migrar la clave **empeora** el dato en vez de mejorarlo.

**Por qué no hay `UPDATE` en la migración.** `mkt_ga4_events` lleva el trigger
`mkt_check_open`, que rechaza cualquier escritura en un run que no esté
`running`. Un `update ... set form_name` sobre runs ya publicados fallaría con
`RUN_CLOSED`. El `add column ... not null default` de Postgres 11+ rellena las
filas existentes sin reescribirlas y sin disparar triggers: el histórico queda en
`(not set)` sin tocarlo.

**Impacto sobre el histórico.** Ninguno más allá de eso: no se borra, no se
recarga y no se reasigna nada. Los envíos anteriores siguen en
`unattributedForms`; la clasificación por formulario empieza con el primer día
que traiga `form_name` de GA4.

**Migración**: `docs/migrations/2026-12-19-form_name.sql` (idempotente, no
destructiva, conserva RLS/permisos/triggers/vistas). Una base nueva puede
aplicar `docs/Daniela_v2.sql` directamente: ya es v2.2.

**Pasos del propietario** (nadie más los ejecuta):

1. Supabase → proyecto `kjwlmtbfyezodvppgixp` → SQL Editor.
2. SQL Editor → pegar el contenido de la migración → *Run*. Es una transacción.
3. Verificar: `form_name` la última columna, `is_nullable = NO`, `default '(not set)'`,
   la PK con 11 columnas y `select form_name, count(*) ... group by 1` sin nulos.
4. Registrar `customEvent:form_name` en GA4 (Admin → Dimensiones personalizadas,
   ámbito de evento) si aún no está.
5. `npm run marketing:doctor` y, cuando GA4 ya la exponga, `npm run marketing:backfill`
   del día en curso para comprobar que `contactForm`/`freeCall` dejan de ser 0.

**Contrato de lectura para el dashboard (1.6.15-B)**:
`readPeriodReport(reader, { from, to }) → PeriodReport` con `traffic`,
`conversions` (`whatsapp`, `contactForm`, `freeCall`, `unattributedForms`,
`formRequests`, `primaryConversions`), `ads`, `rates` y `breakdowns`
(`channel`, `landing`, `campaign`, `event`). Se lee de cinco vistas
(`mkt_v_ga4_totals`, `mkt_v_ga4_traffic`, `mkt_v_ga4_landings`,
`mkt_v_ga4_events`, `mkt_v_ads_campaigns`) en paralelo.
