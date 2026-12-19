# Integración de marketing (GA4 + Google Ads → Supabase)

Capa **de solo lectura**: lee Google Analytics 4 y Google Ads, normaliza los datos
y los publica en las tablas `mkt_*` de Supabase descritas en
[`docs/Daniela_v2.sql`](./Daniela_v2.sql) (contrato v2.1).

No escribe nada en Google, no modifica campañas, GTM, consentimiento ni SEO, y no
guarda datos personales ni clínicos: los términos de búsqueda se clasifican en
memoria (`brand`, `local`, `informational`, `commercial`, `other`) y el término
literal nunca se persiste ni se registra.

## Puesta en marcha

1. Copia `.env.example` a `.env.local` y rellena los valores (nunca los subas al repo).
2. Aplica el contrato en Supabase (una sola vez, en una consulta nueva del SQL Editor):
   `docs/Daniela_v2.sql`.
3. Comprueba la configuración sin escribir nada:

   ```bash
   npm run marketing:doctor          # estático: qué variables hay y cuáles faltan
   npm run marketing:doctor -- --live   # + conectividad real (lee, no escribe)
   ```

## Comandos

```bash
# Simulación: lee las APIs y valida, sin tocar la base de datos
npm run marketing:backfill -- --source=ga4 --from=2026-05-01 --to=yesterday --dry-run
npm run marketing:backfill -- --source=google_ads --from=2026-05-01 --to=yesterday --dry-run

# Importación real (una tarea por dataset y día)
npm run marketing:backfill -- --source=ga4 --from=2026-05-01 --to=yesterday
npm run marketing:backfill -- --source=all --from=2026-05-01 --to=yesterday --concurrency=3

# Reanudar (omite lo ya publicado) o repetir un día concreto
npm run marketing:backfill -- --source=ga4 --from=2026-05-01 --to=yesterday --resume
npm run marketing:backfill -- --source=ga4 --from=2026-05-01 --to=2026-05-01 --force --verbose

# Utilidades
npm run marketing:contract        # aplica el contrato en un Postgres aislado (PGlite)
npm run marketing:types           # regenera los tipos desde el SQL
npm run marketing:types:check     # falla si los tipos no coinciden con el SQL
npm run marketing:doctor -- --live   # diagnóstico sin escribir nada
```

Opciones: `--source=ga4 | google_ads | ads | all | <dataset>`, `--from`, `--to`
(ISO o `yesterday`), `--days=N`, `--dataset=nombre` (repetible), `--resume`,
`--force`, `--dry-run`, `--strict-totals`, `--concurrency=N`, `--batch-size=N`,
`--summary`, `--tz`, `--verbose`, `--help`.

## Variables de entorno

| Variable | Capacidad | Obligatoria |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase | sí |
| `SUPABASE_SECRET_KEY` | Supabase | sí |
| `GOOGLE_CLOUD_PROJECT_ID` | Google | sí (informativa) |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Google | sí |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Google | sí |
| `GA4_PROPERTY_ID` | GA4 | sí (ID numérico de la propiedad, no el `G-…`) |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Ads | **no** (obsoleto desde el 9-sep-2026) |
| `GOOGLE_ADS_CUSTOMER_ID` | Ads | sí (sin guiones) |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | Ads | solo con cuenta gestora (MCC) |
| `MARKETING_TZ` | — | no (por defecto `Europe/Madrid`) |

La validación es **diferida por capacidad**: un `--dry-run` de GA4 funciona sin
Supabase configurado y el build no falla por variables que solo usa producción.
La clave privada nunca aparece en logs: el informe de entorno solo muestra su
longitud. Los ficheros se leen en orden de precedencia `.env.local` >
`env.local` > `.env.development.local` > `.env`: gana el primero que define cada
variable y los conflictos se avisan por nombre de variable y de fichero, nunca
por valor.

## Sincronización diaria

`app/api/cron/marketing-sync`, como **Vercel Schedule** (ruta protegida por
entorno: solo `VERCEL_ENV=production` ejecuta; sin secreto que mantener):

- **GA4:** relee 3 días cerrados (la atribución se ajusta tarde).
- **Ads:** relee 7 días cerrados (las conversiones se atribuyen con retraso).
- **Horario:** una única ejecución diaria, `15 4 * * *` en UTC (05:15 en invierno
  y 06:15 en verano, `Europe/Madrid`). No hay comprobación de hora local, así que
  ni el cambio de horario ni un reintento con retraso se descartan: la
  idempotencia la dan `run_id` y `mkt_publish`.

Detalle de la revisión de seguridad, duración, concurrencia, reintentos y
verificación: [`docs/marketing-cron-revision.md`](./marketing-cron-revision.md).

## Cómo se publican los datos

1. Se crea `mkt_runs` en `running` **antes** de leer la API.
2. Las filas se normalizan, se agrupan por la clave primaria (las métricas
   aditivas se suman) y se escriben dentro de ese `run_id`.
3. La publicación es atómica: `public.mkt_publish(p_run, p_expected, p_limited)`
   comprueba el recuento, marca el run como vigente y deja el anterior sin
   vigencia. Las vistas `mkt_v_*` leen siempre la versión vigente.

Huecos previstos por el contrato y cómo se tratan:

| Situación | Código | Resultado |
| --- | --- | --- |
| Respuesta vacía con datos buenos vigentes | `REVIEW_EMPTY` | no se publica; el run queda en `error` y los datos anteriores siguen vigentes |
| Otro run más nuevo ya publicado | `STALE_RUN` | no se publica; el run queda en `error` |
| Fallo tras escribir parte de las filas | — | run `partial` con las filas ya escritas |
| Fallo antes de escribir | — | run `error` |
| Escritura sobre un run cerrado | `RUN_CLOSED` | lo rechaza el trigger del contrato |
| Totales que no cuadran | `TOTALS_MISMATCH` | aviso (o error con `--strict-totals`) |

## Eventos de GA4 y dimensiones de contexto

- **Un único informe por día** para `mkt_ga4_events` con la misma lista blanca de
  eventos en todos los informes: nunca se concatenan dos informes, así que diez
  clics reales siguen siendo diez aunque cambien las dimensiones disponibles.
- Se piden las dimensiones de contexto que estén **registradas** en la propiedad
  (`customEvent:channel`, `customEvent:location`, `customEvent:page_context`),
  hasta el límite de 9 dimensiones por informe; las que falten se rellenan con
  `(not set)` y se avisa en las notas. Los periodos históricos sin dimensiones
  personalizadas se siguen importando.
- La fecha del intervalo se usa como filtro (`dateRanges`), no como dimensión.
- Se consulta `landingPage` (ruta sin parámetros) en lugar de
  `landingPagePlusQueryString`.

## Google Ads (v26)

- API `v26`; sin `pageSize` (el tamaño de página está fijado en 10.000) y con
  `nextPageToken` para paginar.
- El **nivel de acceso** (Explorer) lo determina el proyecto de Google Cloud que
  firma las credenciales: no se envía la cabecera `developer-token` y
  `GOOGLE_ADS_DEVELOPER_TOKEN` ya no es obligatoria.
- `cost_micros` se guarda como entero exacto (nunca como coma flotante).

## Pruebas

```bash
npm test                       # 126 pruebas en 15 ficheros (12 de marketing)
npm run build
```

Las pruebas de marketing corren contra **PGlite** (Postgres en memoria) aplicando
el contrato real: ejercitan triggers, RLS, `mkt_publish`, concurrencia, cambios de
hora, paginación y clasificación de términos sin tocar la base de datos real ni
necesitar credenciales.

## Problemas frecuentes

| Síntoma | Causa y solución |
| --- | --- |
| `GA4 metadata 403 … PERMISSION_DENIED` | La cuenta de servicio no tiene acceso a la propiedad: añádela como **Lector** en GA4 → Administrar → Acceso a la propiedad (el ID debe ser el numérico, no el `G-…`). |
| `error:1E08010C:DECODER routines::unsupported` | La clave privada llegó con los saltos escapados (`\u005cn`). El cargador de entorno los reconstruye; si persiste, revisa que el valor no esté truncado. |
| `NEXT_PUBLIC_SUPABASE_URL: debe ser una URL https` | Falta la URL del proyecto (`https://<ref>.supabase.co`). No es la clave: `SUPABASE_SECRET_KEY` es otra variable y debe ser la clave **secreta**, no la publicable. |
| `faltan variables de entorno para ads: GOOGLE_ADS_CUSTOMER_ID` | Falta el ID de cliente de Ads (sin guiones). El token de desarrollador ya no se exige. |
| `RequestError.PAGE_SIZE_NOT_SUPPORTED` | Se están enviando `pageSize`/`page_size`: en v26 el tamaño está fijado en 10.000 y el campo está retirado. |
| `customEvent:*` no aparece en el informe | La dimensión personalizada no está registrada en GA4 (Administrar → Definiciones personalizadas). El importe continúa con `(not set)` hasta que lo esté. |
| `REVIEW_EMPTY` en un día concreto | La API devolvió un resultado vacío y ya había datos publicados: no se pisa lo bueno. Repite con `--force` solo si estás seguro. |

## Pendiente de la infraestructura (fuera del código)

- Aplicar `docs/Daniela_v2.sql` en el Supabase real.
- Confirmar el proyecto de Google Cloud que da el nivel de acceso a la Ads API
  (Explorer): el token de desarrollador quedó obsoleto el 9-sep-2026.
- Registrar en GA4 las dimensiones personalizadas `channel`, `location` y
  `page_context` (evento) para activar el desglose de contexto.
- Cargar las variables de producción en Vercel (Preview y producción separados).
- Primera importación real desde 2026-05-01 (empezar con `--dry-run`).
- Dashboard privado de comparación (inversión, visitas y solicitudes): no
  implementado todavía, por indicación del propietario.
