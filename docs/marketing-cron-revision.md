# Cron diario de marketing · migración a Vercel Schedules

Alcance: `app/api/cron/marketing-sync`, `lib/marketing/cron.ts`,
`lib/marketing/env.ts`, `vercel.json` y sus pruebas.
No toca páginas públicas, formularios, GTM, campañas ni SEO. No modifica
`mkt_quality` ni `mkt_outcomes`.

La sincronización diaria **dejó de ser un Cron Job** (target `path` con
`CRON_SECRET`) y ahora es un **Schedule de Vercel** con el disparador
`schedule/v1beta`, resuelto por `lib/marketing/schedule.ts`.

## 1. Qué cambia respecto al Cron Job

| | Cron Job (antes) | Vercel Schedules (ahora) |
| --- | --- | --- |
| Declaración | `vercel.json` → `crons[]` con `path` | `vercel.json` → `schedules{}` con `function` |
| URL | Pública (`/api/cron/marketing-sync`) | La misma ruta sigue existiendo, pero **solo ejecuta en producción** |
| Autenticación | `CRON_SECRET` (Bearer) | **Puerta de entorno** (`VERCEL_ENV=production`) + cabeceras CloudEvent |
| Ejecución | Una vez al día | Igual: `15 4 * * *` |

Al usar el disparador `schedule/v1beta`, el handler va resuelto en
`lib/marketing/schedule.ts` (parseo del CloudEvent + puerta de entorno) y **el
secreto desaparece**:
se eliminan `CRON_SECRET`, `secretMatches`, `readProvidedSecret`,
`evaluateCronGate`, la capacidad `cron` de `lib/marketing/env.ts` y sus entradas
en `.env.example`/`doctor`. Ya no hay nada que rotar ni que configurar a mano.

## 2. Aislamiento de Preview

- Un Schedule **solo se ejecuta sobre el despliegue de producción**; los
  despliegues de Preview no reciben la invocación del programador.
- **La ruta sí es alcanzable por HTTP.** Es una ruta de Next: el disparador
  `schedule/v1beta` no la oculta, y las cabeceras CloudEvent se validan en
  *forma*, no en firma, así que cualquiera podría escribirlas a mano. La
  protección real es la **puerta de entorno** de `lib/marketing/schedule.ts`:
  sin `VERCEL_ENV=production` la respuesta es **403** antes de crear el runtime,
  aunque estén cargadas todas las variables de entorno (tener credenciales no es
  autorización). Queda cubierto por `tests/marketing/schedule.test.ts`.
- Las cabeceras de CloudEvent las valida `parseScheduleEvent` antes de ejecutar
  el handler: `ce-specversion` (`1.0`), `ce-type`
  (`com.vercel.schedule.v1beta`), `ce-source`, `ce-id` y las
  `ce-vss*` (`scheduleid`, `schedulename`, `namespace`, `scheduledat`,
  `schedulesource`, `expression`). Si falta alguna o no cuadra, la respuesta es
  **400** y no se crea el runtime ni se toca Supabase.
- Ya no existe la válvula `MARKETING_CRON_ALLOW_LOCAL` (se ha retirado del
  código): la ejecución manual fuera de producción no es un caso soportado.
- RLS del contrato (sin cambios): las tablas `mkt_*` están con RLS y
  `service_role` es el único rol con privilegios; `anon`/`authenticated` no leen
  ni escriben. Las vistas `mkt_v_*` solo conceden `select` a `service_role`.

## 3. Reintentos

- Toda llamada a Google (GA4 Data API y Google Ads API) pasa por
  `withRetry` (`lib/marketing/retry.ts`):
  - `attempts = 4`; backoff exponencial `baseDelayMs = 500` → `maxDelayMs = 30 s`
    con **jitter** (±25 %);
  - reintenta **429, 408 y 5xx** y fallos de red/timeout; **no** reintenta otros 4xx.
- El `run_id` por (dataset, cuenta, día) y `mkt_publish` garantizan la
  idempotencia: un reintento no duplica datos.
- Nota de duración: con `concurrency=3` y ventana 3+7 días, el peor caso teórico
  (varios 429 seguidos) se mantiene dentro del presupuesto de 300 s, pero
  conviene vigilar la primera ejecución real (ver § 8).

## 4. Duración de la función en Vercel

- `app/api/cron/marketing-sync/route.ts` declara
  `export const maxDuration = 300` con `runtime = 'nodejs'`.
- **Verificado contra la documentación oficial de Vercel** (Functions →
  Limitations): *«Maximum duration — Hobby: 300s default and maximum. Pro and
  Enterprise: 300s default, 800s maximum…»*. Es decir, **300 s es válido y es el
  máximo del plan Hobby**; no provoca error de build.
- El build de Vercel lo confirma: `.vc-config.json` de la función lleva
  `runtime: nodejs22.x`, `maxDuration: 300` y
  `triggers: [{ "type": "schedule/v1beta" }]` (Vercel normaliza el nombre: en
  `vercel.json` se declara como `experimentalTriggers` y en el build output
  sale como `triggers`).

## 5. Protección frente a ejecuciones simultáneas

La seguridad no depende del scheduler, sino del **contrato SQL**:

- `create unique index mkt_current on mkt_runs(dataset, account_id, day) where is_current`
  → no puede haber dos versiones vigentes para la misma clave.
- `mkt_publish` toma `for update` sobre el run y un
  `pg_advisory_xact_lock(hashtextextended(dataset:account:day))` → serializa las
  publicaciones; el run más antiguo que llega tarde falla con **`STALE_RUN`**.
- El trigger `mkt_check_open` rechaza escribir en un run ya cerrado
  (`RUN_CLOSED`).
- Resultado: dos ejecuciones concurrentes dejan **una única versión vigente por
  (dataset, cuenta, día)**.

## 6. Programación en `vercel.json`

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "functions": {
    "app/api/cron/marketing-sync/route.ts": {
      "experimentalTriggers": [{ "type": "schedule/v1beta" }]
    }
  },
  "schedules": {
    "marketing-sync": {
      "schedule": "15 4 * * *",
      "timezone": "UTC",
      "function": "api/cron/marketing-sync"
    }
  }
}
```

- `15 4 * * *` en UTC cae a las **05:15 en invierno** y **06:15 en verano**
  (`Europe/Madrid`). No se comprueba la hora local a propósito (una sola
  ejecución diaria en UTC): así ni el cambio de horario ni un reintento con
  retraso se descartan.
- `function: "api/cron/marketing-sync"` es el **identificador del build**:
  la ruta del `.func` bajo `.vercel/output/functions` sin la extensión.
  Verificado con un `vercel build` local
  (`.vercel/output/functions/api/cron/marketing-sync.func`).
- El **nombre** del schedule (`marketing-sync`) es su identidad: cambiarlo borra
  su estado y su historial dentro de Vercel.
- Límite del plan Hobby: los Schedules se ejecutan como mucho **una vez cada 15
  minutos** y Vercel aplica un *jitter* de hasta 15 minutos. `15 4 * * *` está
  muy por dentro del límite.
- La ventana de relectura no cambia: `runIncremental` reelee **3** días cerrados
  de GA4 y **7** de Ads (`from = hoy − N`, `to = ayer`). Todos los cálculos de
  día usan componentes de calendario + `Intl` (`lib/marketing/dates.ts`);
  **nunca** se resta «24 h», de modo que el DST no desplaza ni duplica el día.

## 7. Fallo parcial y versión anterior

- Un fallo **después** de crear el run lo cierra como `partial` (si ya escribió
  filas) o `error` (si no), **solo si sigue en `running`**; el run queda con
  `is_current = false`.
- Por tanto la **versión anterior vigente se conserva** y las vistas `mkt_v_*`
  siguen sirviendo los datos buenos. Igual con `REVIEW_EMPTY` (respuesta vacía
  con datos previos) y `STALE_RUN`.

## 8. Verificación local (pruebas)

`npm test` (vitest). Casos relevantes:

| Fichero | Prueba | Qué demuestra |
| --- | --- | --- |
| `tests/marketing/schedules-config.test.ts` | `vercel.json · Vercel Schedules` (4 casos) | No hay `crons`; el disparador `schedule/v1beta` está declarado; el schedule apunta al identificador de build (no a una `path`); nombre y cadencia estables |
| `tests/marketing/cron.test.ts` | `relee la ventana correcta (3/7) … cambio de horario` | La ventana 3/7 correcta en los dos cambios de hora |
| `tests/marketing/cron.test.ts` | `dos ejecuciones simultáneas … una sola versión vigente` | Concurrencia: 0 días con doble vigente |
| `tests/marketing/backfill.test.ts` | `runIncremental a través del cambio de horario (DST)` | 3 días GA4 y 7 Ads exactos el 29-mar y el 25-oct, y la víspera |
| `tests/marketing/sync.test.ts` | `un fallo parcial conserva la versión anterior vigente` | El run parcial no pisa la versión buena; la vista no cambia |

Resultado: **126 pruebas / 15 ficheros en verde**. Además `vercel build`
completa y deja en `.vercel/output/config.json` la entrada `schedules`
resuelta a `api/cron/marketing-sync`, con `crons: []`.

### Bloqueos y riesgos

- **R1 — No se puede time-travel en producción:** el comportamiento real del
  scheduler solo se confirma con la **primera ejecución programada** (§ 9).
- **R2 — Credenciales de producción:** mientras `SUPABASE_*`, la cuenta de
  servicio de Google, `GA4_PROPERTY_ID` y `GOOGLE_ADS_CUSTOMER_ID` no estén
  cargadas en el entorno **Production** de Vercel, la ejecución fallará con
  `CONFIG_MISSING`.
- **R3 — Identificador de la función:** `api/cron/marketing-sync` está
  verificado con un `vercel build` local; si algún día se mueve el fichero de
  ruta o cambia el adaptador de Next, hay que revalidarlo desplegando y
  comprobando que el schedule aparece asociado a la función.
- **R4 — Duración:** vigilar el primer run (§ 4); si acercara a 300 s, bajar
  `concurrency` (la ventana 3/7 es fija).

## 9. Pasos de activación (producción, fuera de Git)

1. Cargar en Vercel → **Production** (distintas de Preview) las variables del
   `.env.example`: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
   `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`,
   `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, `GA4_PROPERTY_ID`,
   `GOOGLE_ADS_CUSTOMER_ID`. (Ya **no** hace falta `CRON_SECRET`.)
2. **No** cargar credenciales reales de Supabase en Preview.
3. Desplegar en producción una vez. Vercel registra el schedule `marketing-sync`
   al desplegar; comprobarlo en el panel (Schedules) o con
   `vercel schedules ls`.
4. Esperar a la primera ejecución programada (`15 4 * * *` UTC) y verificar en
   `mkt_runs` que se crean runs `success` de los **últimos 3 días (GA4)** y
   **7 días (Ads)**, sin duplicar versiones vigentes. La ejecución aparece en el
   historial de Vercel con su `executionId`.
5. Si algo falla, revisar el log de la ejecución en Vercel (mensajes de
   `MarketingError`, sin tokens).

## 10. Diagnóstico de errores y recuperación

Dónde mirar, en este orden:

1. **Vercel → proyecto → Schedules / historial de la función**: deja el
   `executionId` de cada disparo y el estado (200 = handler terminó; 500 =
   excepción relanzada).
2. **Log de la ejecución**: el handler registra
   `sincronización diaria finalizada` con `ok`, `schedule`, `executionId`,
   `scheduledAt`, `ranAt` y, por fuente, `days`, `rows`, `byStatus`; o
   `sincronización diaria fallida` con `detail` (mensaje de `MarketingError`,
   recortado a 200 caracteres y **sin tokens ni respuestas crudas**).
3. **`mkt_runs`** en Supabase (solo lectura): estado del día,
   `is_current`, `error_code`, `finished_at`.

| Síntoma | Causa probable | Qué hacer |
| --- | --- | --- |
| **400** en el historial, sin log de la app | Petición que no es un Schedule (falta o no cuadra una cabecera `ce-*`). Típico si alguien llama a la función a mano o desde un Preview. | Nada: es el comportamiento correcto (§ 2). El cron real llega por el programador, no por HTTP manual. |
| **500** + `CONFIG_MISSING` | Falta una variable en **Production** (§ 9.1) — o se cargó en Preview y no en Production. | Cargar la variable en Production y **redesplegar** (Vercel no re-lee el entorno en caliente). |
| **500** + error de GA4/Ads (403, quota) | Credenciales o permisos de la cuenta de servicio, o 429 agotado tras los 4 intentos. | Revisar el `detail`; si es 403, el correo de servicio no está dado de alta en la propiedad/cuenta. Un 429 transitorio se resuelve solo en la siguiente ejecución. |
| Run en `partial` / `error` | Fallo a mitad de una fuente. | **No hace falta intervenir**: la versión anterior del día sigue vigente y las vistas `mkt_v_*` no cambian (§ 7). Se recupera en la ejecución del día siguiente. |
| `STALE_RUN` en el log | Dos ejecuciones solapadas; la que llega tarde pierde. | Esperado (§ 5). No hay pérdida de datos. |
| `RUN_CLOSED` | Intento de escribir en un run ya cerrado. | Solo puede venir de un reintento mal encadenado; el día siguiente vuelve a publicar. |
| `REVIEW_EMPTY` | La API devolvió vacío y **había** datos previos. | Igual que `partial`: se conserva lo bueno. Si se repite, revisar en Google si de verdad no hubo actividad. |
| `mkt_runs` sin filas nuevas | El schedule no se disparó (proyecto sin desplegar, schedule no registrado). | Comprobar el schedule en el panel o `vercel schedules ls`; redesplegar. |

**Recuperación de días sueltos** (procedimiento, sin credenciales en Git): el
backfill manual existe para rehacer un rango concreto cuando la API de Google ya
tiene los datos definitivos:

```bash
npm run marketing:backfill -- --from 2026-07-01 --to 2026-07-03 \
  --dataset ga4_totals,ads_campaigns   # añade --dry-run para simular
```

Es idempotente por `run_id`: reejecutarlo no duplica; solo deja sin vigencia la
versión anterior y publica la nueva. Requiere las mismas variables que el cron y
escribe **solo** sobre `mkt_*` (`--dry-run` no escribe nada). No se ejecuta en
esta tarea: no hay escrituras reales.

**Desactivar temporalmente**: quitar el disparador `schedule/v1beta` de
`app/api/cron/marketing-sync/route.ts` en `vercel.json` y desplegar; la función
deja de programarse (no hay que borrar secretos: ya no hay ninguno).

> La tarea queda **pendiente** de comprobar la primera ejecución programada en
> producción (§ 9.4).
