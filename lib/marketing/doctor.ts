/**
 * Diagnóstico de configuración y conectividad.
 *
 * Solo lee: no crea runs, no escribe filas, no publica nada. Sirve para
 * comprobar credenciales y permisos antes de una importación real.
 *
 * Uso: `npm run marketing:doctor` (estático) y `npm run marketing:doctor -- --live`
 * (añade llamadas reales a GA4, Google Ads y Supabase).
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { DEFAULT_ENV_FILES, loadEnvFiles } from './env-file'
import { resolveDatasets, resolveSourceSelection } from './datasets'
import { describeMarketingEnv, checkSupabaseCredentials, resolveMarketingEnv, type EnvSource } from './env'
import { capabilitiesFor, type SourceSelection } from './runtime'
import { createMarketingClient } from './supabase'
import { ADS_SCOPE, authorizedFetch, createServiceAccountTokens, GA4_SCOPE, type FetchLike } from './google/auth'
import { createAdsClient } from './google/ads'
import {
  createGa4Client,
  EVENT_CONTEXT_DIMENSIONS,
  EVENT_FORM_NAME_DIMENSION,
  missingContextDimensions,
  RETIRED_CONTEXT_DIMENSION,
} from './google/ga4'
import { FORM_EVENT } from './conversions'
import { addDays, todayIn } from './dates'
import { NOT_SET } from './normalize'
import { CONTRACT_SHA256 } from './types.generated'

export type DoctorCheck = {
  name: string
  /** `null` = no comprobado (por ejemplo, credenciales ausentes). */
  ok: boolean | null
  detail: string
}

export type DoctorReport = {
  checks: DoctorCheck[]
  ok: boolean
  live: boolean
}

export type DoctorOptions = {
  cwd?: string
  live?: boolean
  /** Selector `--source` tal cual: `ga4`, `google_ads`, `ads`, `all` o un dataset. */
  source?: string
  envFiles?: readonly string[]
  fetchImpl?: FetchLike
  /** Entorno ya resuelto (tests). Si se omite, se cargan los ficheros de entorno. */
  source_env?: EnvSource
}

const CONTRACT_PATH = 'docs/Daniela_v2.sql'

export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorReport> {
  const cwd = options.cwd ?? process.cwd()
  const live = options.live ?? false
  const source = options.source ?? 'all'
  const checks: DoctorCheck[] = []

  let env: EnvSource = options.source_env ?? process.env
  if (!options.source_env) {
    const loaded = loadEnvFiles({ cwd, files: options.envFiles ?? DEFAULT_ENV_FILES })
    env = { ...process.env }
    checks.push({
      name: 'ficheros de entorno',
      ok: loaded.files.length > 0,
      detail:
        loaded.files.length === 0
          ? `no se encontró ninguno de: ${(options.envFiles ?? DEFAULT_ENV_FILES).join(', ')}`
          : `${loaded.files.map((file) => `${file.file} (${file.keys.length} claves)`).join(', ')} · precedencia: ${loaded.precedence.join(' > ')}`,
    })
    // Un conflicto no es un error (gana el primer fichero), pero suele explicar
    // "por qué la variable que acabo de cambiar no se aplica".
    checks.push({
      name: 'conflictos entre ficheros de entorno',
      ok: loaded.conflicts.length === 0 ? true : null,
      detail:
        loaded.conflicts.length === 0
          ? 'sin variables repetidas con valores distintos'
          : loaded.conflicts
              .map((conflict) => `${conflict.variable} definida con valores distintos en ${conflict.files.join(' y ')}`)
              .join('; '),
    })
  }

  const supabaseCredentials = checkSupabaseCredentials(env)
  checks.push({
    name: 'credenciales de Supabase',
    ok: supabaseCredentials.ok,
    detail: supabaseCredentials.detail,
  })

  // Selector `--source`: se resuelve a datasets concretos y de ahí salen las
  // capacidades exigidas, así que un alias mal escrito se detecta aquí.
  let selection: SourceSelection = 'all'
  try {
    const descriptors = resolveDatasets(source)
    selection = resolveSourceSelection(source)
    checks.push({
      name: 'selector --source',
      ok: true,
      detail: `${source} → ${descriptors.map((descriptor) => descriptor.dataset).join(', ')} (capacidades: ${capabilitiesFor(selection, false).join(', ')})`,
    })
  } catch (error) {
    checks.push({ name: 'selector --source', ok: false, detail: errorMessage(error) })
  }

  const resolution = resolveMarketingEnv(env)
  const needed = new Set(capabilitiesFor(selection, false))
  const missing = resolution.missing.filter((name) =>
    describeMarketingEnv(env).some(
      (entry) => entry.variable === name && entry.capability.some((capability) => needed.has(capability)),
    ),
  )
  checks.push({
    name: 'variables de entorno',
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? `${resolution.present.length} variables presentes`
        : `faltan: ${missing.join(', ')}`,
  })
  for (const problem of resolution.problems) {
    checks.push({ name: `variable ${problem.variable}`, ok: false, detail: problem.reason })
  }

  // Variables obsoletas: se avisa (ok: true) porque no bloquean nada, pero
  // tenerlas puestas hace pensar que siguen siendo necesarias.
  for (const entry of describeMarketingEnv(env)) {
    if (!entry.deprecated || !entry.present) continue
    checks.push({
      name: `variable obsoleta ${entry.variable}`,
      ok: true,
      detail: 'ya no se usa ni se envía en las peticiones; puede eliminarse',
    })
  }

  // Integridad del contrato SQL: debe coincidir con el hash con el que se
  // generaron los tipos.
  try {
    const sql = readFileSync(resolve(cwd, CONTRACT_PATH), 'utf8')
    const hash = createHash('sha256').update(sql).digest('hex')
    checks.push({
      name: 'contrato SQL',
      ok: hash === CONTRACT_SHA256,
      detail:
        hash === CONTRACT_SHA256
          ? `${CONTRACT_PATH} coincide con los tipos generados (${hash.slice(0, 12)}…)`
          : `el contrato cambió: ejecuta \`npm run marketing:types\` (${hash.slice(0, 12)}… ≠ ${CONTRACT_SHA256.slice(0, 12)}…)`,
    })
  } catch {
    checks.push({ name: 'contrato SQL', ok: false, detail: `no se pudo leer ${CONTRACT_PATH}` })
  }

  const fetchImpl = options.fetchImpl ?? fetch
  const { env: resolved } = resolution

  // GA4: metadatos de la propiedad (requiere credenciales).
  if (live) {
    if (!resolved.googleClientEmail || !resolved.googlePrivateKey || !resolved.ga4PropertyId) {
      checks.push({ name: 'GA4 Data API', ok: null, detail: 'sin credenciales de GA4' })
    } else {
      try {
        const client = createGa4Client({
          propertyId: resolved.ga4PropertyId,
          fetch: authorizedFetch(
            createServiceAccountTokens({
              clientEmail: resolved.googleClientEmail,
              privateKey: resolved.googlePrivateKey,
              scopes: [GA4_SCOPE],
            }),
            fetchImpl,
          ),
        })
        const metadata = await client.metadata()
        checks.push({
          name: 'GA4 Data API',
          ok: metadata.dimensions.length > 0,
          detail: `propiedad ${resolved.ga4PropertyId}: ${metadata.dimensions.length} dimensiones, ${metadata.metrics.length} métricas`,
        })
        // Dimensiones de contexto del informe de eventos: si faltan, las filas se
        // completan con `(not set)` y el desglose queda incompleto, pero la
        // importación no se detiene (compatibilidad con periodos históricos).
        const missingContext = missingContextDimensions(metadata.dimensions)
        checks.push({
          name: 'GA4 dimensiones de contexto',
          ok: missingContext.length === 0 ? true : null,
          detail:
            missingContext.length === 0
              ? `${EVENT_CONTEXT_DIMENSIONS.map((entry) => entry.dimension).join(', ')} registradas (desglose completo)`
              : `sin registrar: ${missingContext.join(', ')} (se escribe "${NOT_SET}" hasta que se creen en GA4). ` +
                `${RETIRED_CONTEXT_DIMENSION} ya no se pide: no la enviaba ningún componente`,
        })
        // Dimensión que separa el formulario de contacto del de llamada gratuita.
        // Sin ella no se pierde nada: los envíos se escriben como no atribuidos.
        const hasFormName = metadata.dimensions.includes(EVENT_FORM_NAME_DIMENSION)
        checks.push({
          name: 'GA4 dimensión form_name',
          ok: hasFormName ? true : null,
          detail: hasFormName
            ? `${EVENT_FORM_NAME_DIMENSION} registrada: los envíos nuevos se pueden separar por formulario`
            : `${EVENT_FORM_NAME_DIMENSION} sin registrar: todos los envíos cuentan como no atribuidos hasta que se cree en GA4`,
        })

        // `form_submit` es el nombre que GTM envía a GA4. Estar en
        // `ALLOWED_EVENTS` no basta: si el evento no llega, no hay nada que contar.
        const to = todayIn()
        const from = addDays(to, -29)
        const events = await client.runReport({
          dimensions: ['eventName'],
          metrics: ['eventCount'],
          from,
          to,
          limit: 200,
        })
        const formRows = events.rows.filter((row) => row.dimensions.eventName === FORM_EVENT)
        const formCount = formRows.reduce((total, row) => total + Number(row.metrics.eventCount ?? 0), 0)
        checks.push({
          name: `GA4 evento ${FORM_EVENT}`,
          ok: formRows.length > 0 ? true : null,
          detail:
            formRows.length > 0
              ? `${formCount} evento(s) entre ${from} y ${to}: la etiqueta de GTM está enviando envíos`
              : `sin datos entre ${from} y ${to}: ni envíos reales ni etiqueta activa (no es un fallo del importador)`,
        })
      } catch (error) {
        checks.push({ name: 'GA4 Data API', ok: false, detail: errorMessage(error) })
      }
    }

    if (!resolved.googleClientEmail || !resolved.googlePrivateKey || !resolved.adsCustomerId) {
      checks.push({ name: 'Google Ads API', ok: null, detail: 'sin credenciales de Google Ads' })
    } else {
      try {
        const client = createAdsClient({
          customerId: resolved.adsCustomerId,
          loginCustomerId: resolved.adsLoginCustomerId,
          fetch: authorizedFetch(
            createServiceAccountTokens({
              clientEmail: resolved.googleClientEmail,
              privateKey: resolved.googlePrivateKey,
              scopes: [ADS_SCOPE],
            }),
            fetchImpl,
          ),
        })
        const customer = await client.customer()
        checks.push({
          name: 'Google Ads API',
          ok: true,
          detail: `cuenta ${resolved.adsCustomerId}: divisa ${customer.currency}${customer.timeZone ? `, zona ${customer.timeZone}` : ''}`,
        })
      } catch (error) {
        checks.push({ name: 'Google Ads API', ok: false, detail: errorMessage(error) })
      }
    }

    if (!resolved.supabaseUrl || !resolved.supabaseSecretKey) {
      checks.push({ name: 'Supabase', ok: null, detail: 'sin credenciales de Supabase' })
    } else {
      try {
        const client = createMarketingClient({ env: resolved })
        const runs = await client
          .from('mkt_runs')
          .select('dataset,account_id,day,row_count,status', { count: 'exact' })
          .eq('is_current', true)
          .order('day', { ascending: false })
          .limit(5)
        if (runs.error) throw new Error(runs.error.message)
        const views = await client.from('mkt_v_ga4_totals').select('day').limit(1)
        if (views.error) throw new Error(views.error.message)
        const datasets = (runs.data ?? []).map((row) => `${row.dataset}@${row.day}`).join(', ')
        checks.push({
          name: 'Supabase',
          ok: true,
          detail: `${runs.count ?? 0} runs vigentes${datasets ? `: ${datasets}` : ' (sin datos todavía)'}`,
        })
      } catch (error) {
        checks.push({ name: 'Supabase', ok: false, detail: errorMessage(error) })
      }
    }
  }

  return { checks, ok: checks.every((check) => check.ok !== false), live }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300)
  return String(error).slice(0, 300)
}
