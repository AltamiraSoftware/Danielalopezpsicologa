# Tarea 1.6.14 · Revisión del cron diario de marketing

Alcance: `app/api/cron/marketing-sync`, `lib/marketing/cron.ts`,
`lib/marketing/backfill.ts` (ventana diaria), `vercel.json` y sus pruebas.
No toca páginas públicas, formularios, GTM, campañas ni SEO. No modifica
`mkt_quality` ni `mkt_outcomes`.

## 1. Autenticación (`CRON_SECRET`)

- La puerta (`evaluateCronGate`) exige `CRON_SECRET`:
  - sin configurar → **500** (`CRON_SECRET no configurado`);
  - secreto distinto → **401** (`no autorizado`);
  - secreto correcto pero `VERCEL_ENV !== 'production'` → **403**.
- Comparación **en tiempo constante** (`secretMatches`: sha256 + `timingSafeEqual`);
  nunca revela longitud ni contenido.
- El secreto se acepta por `Authorization: Bearer <secreto>` (lo que envía Vercel
  Cron) o por la cabecera `x-cron-secret` (`readProvidedSecret`).
- `CRON_SECRET` es obligatorio para la capacidad `cron` (`lib/marketing/env.ts`);
  el `doctor` solo muestra presencia/longitud/huella, nunca el valor.

## 2. Permisos y aislamiento de Preview

- El endpoint es **solo producción**: en `production` pasa; en `preview`,
  `development` o sin `VERCEL_ENV` responde **403**.
- La puerta es **la primera barrera**: si no pasa, no se construye el `runtime`
  ni se crea el cliente de Supabase (`service_role`). Por tanto **un despliegue
  de Preview no puede escribir en la base real**.
- Única excepción, explícita y opt-in: `MARKETING_CRON_ALLOW_LOCAL=true`
  (`allowOverride`) permite ejecutar fuera de producción. **No debe estar
  definida en Preview ni en producción** salvo para una prueba manual
  controlada (ver § 8, riesgo R3).
- RLS del contrato: las tablas `mkt_*` están con RLS y `service_role` es el
  único rol con privilegios; `anon`/`authenticated` no leen ni escriben. Las
  vistas `mkt_v_*` solo conceden `select` a `service_role`.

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

## 5. Protección frente a ejecuciones simultáneas

El plan Hobby dispara el cron **una vez al día** y no solapa consigo mismo, pero
un reintento manual podría coincidir con la ejecución programada. La seguridad
no depende del scheduler, sino del **contrato SQL**:

- `create unique index mkt_current on mkt_runs(dataset, account_id, day) where is_current`
  → no puede haber dos versiones vigentes para la misma clave.
- `mkt_publish` toma `for update` sobre el run y un
  `pg_advisory_xact_lock(hashtextextended(dataset:account:day))` → serializa las
  publicaciones; el run más antiguo que llega tarde falla con **`STALE_RUN`**.
- El trigger `mkt_check_open` rechaza escribir en un run ya cerrado
  (`RUN_CLOSED`).
- Resultado: dos ejecuciones concurrentes dejan **una única versión vigente por
  (dataset, cuenta, día)**.

## 6. Ventana diaria (3 días GA4 / 7 de Ads) y cambio de horario

- `vercel.json`: `{"path": "/api/cron/marketing-sync", "schedule": "15 4 * * *"}`
  (UTC). En `Europe/Madrid` cae a las **05:15 en invierno** y **06:15 en verano**.
- No se comprueba la hora local a propósito (una sola ejecución diaria en UTC):
  así ni el cambio de horario ni un reintento con retraso se descartan.
- `runIncremental`: GA4 relee **3** días cerrados, Ads **7**
  (`from = hoy − N`, `to = ayer`). Todos los cálculos de día usan componentes de
  calendario + `Intl` (`lib/marketing/dates.ts`); **nunca** se resta «24 h», de
  modo que el DST no desplaza ni duplica el día.

## 7. Fallo parcial y versión anterior

- Un fallo **después** de crear el run lo cierra como `partial` (si ya escribió
  filas) o `error` (si no), **solo si sigue en `running`**; el run queda con
  `is_current = false`.
- Por tanto la **versión anterior vigente se conserva** y las vistas `mkt_v_*`
  siguen sirviendo los datos buenos. Igual con `REVIEW_EMPTY` (respuesta vacía
  con datos previos) y `STALE_RUN`.

## 8. Verificación local (pruebas)

`npm test` (vitest). Casos añadidos/extendidos en esta tarea:

| Fichero | Prueba | Qué demuestra |
| --- | --- | --- |
| `tests/marketing/cron.test.ts` | `Preview (VERCEL_ENV=preview) … 403` | Preview/development bloqueados con el secreto correcto |
| `tests/marketing/cron.test.ts` | `relee la ventana correcta (3/7) … cambio de horario` | La ventana 3/7 correcta en los dos cambios de hora |
| `tests/marketing/cron.test.ts` | `dos ejecuciones simultáneas … una sola versión vigente` | Concurrencia: 0 días con doble vigente |
| `tests/marketing/backfill.test.ts` | `runIncremental a través del cambio de horario (DST)` | 3 días GA4 y 7 Ads exactos el 29-mar y el 25-oct, y la víspera |
| `tests/marketing/sync.test.ts` | `un fallo parcial conserva la versión anterior vigente` | El run parcial no pisa la versión buena; la vista no cambia |

Resultado: **130 pruebas / 14 ficheros en verde** y `next build` correcto
(`/api/cron/marketing-sync` marcado como dinámico).

### Bloqueos y riesgos

- **R1 — No se puede time-travel en producción:** el comportamiento real del
  scheduler solo se confirma con la **primera ejecución programada** (§ 9).
- **R2 — Credenciales de producción:** mientras `SUPABASE_*`, la cuenta de
  servicio de Google, `GA4_PROPERTY_ID`, `GOOGLE_ADS_CUSTOMER_ID` y
  `CRON_SECRET` no estén cargadas en el entorno **Production** de Vercel, el
  cron responderá 500/`CONFIG_MISSING`.
- **R3 — `MARKETING_CRON_ALLOW_LOCAL`:** debe permanecer **sin definir** en
  Preview y Production; si se define en Preview, ese despliegue podría ejecutar
  la sincronización (y, con credenciales reales, escribir). Es opt-in explícito.
- **R4 — Duración:** vigilar el primer run (ver § 4); si acercara a 300 s, bajar
  `concurrency` o el rango no aplica (la ventana 3/7 es fija).

## 9. Pasos de activación (producción, fuera de Git)

1. Cargar en Vercel → **Production** (distintas de Preview) las variables del
   `.env.example`: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
   `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`,
   `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, `GA4_PROPERTY_ID`,
   `GOOGLE_ADS_CUSTOMER_ID`, `CRON_SECRET`. Dejar `MARKETING_CRON_ALLOW_LOCAL`
   **sin definir**.
2. **No** cargar credenciales reales de Supabase en Preview.
3. Desplegar en producción una vez; confirmar que `/api/cron/marketing-sync`
   responde **403** sin `Authorization` válido y **401** con un secreto erróneo.
4. Esperar a la primera ejecución programada (`15 4 * * *` UTC) y verificar en
   `mkt_runs` que se crean runs `success` de los **últimos 3 días (GA4)** y
   **7 días (Ads)**, sin duplicar versiones vigentes.
5. Si algo falla, revisar el log del endpoint (mensajes de `MarketingError`, sin
   tokens) y, solo si procede, relanzar manualmente con el `Authorization`
   correcto.

> La tarea queda **pendiente** de comprobar la primera ejecución programada en
> producción (§ 9.4).
