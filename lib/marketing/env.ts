/**
 * Validación DIFERIDA de variables de entorno.
 *
 * Nada se valida al importar el módulo: se valida cuando una tarea concreta pide
 * las capacidades que necesita (`supabase`, `ga4`, `ads`, `cron`). Así un
 * `--dry-run` de GA4 funciona aunque Supabase todavía no esté configurado, y el
 * build no falla por variables que solo usa producción.
 *
 * Nunca se registra ni se devuelve el valor de un secreto: solo su presencia,
 * longitud y una huella sha256 truncada.
 */

import { createHash } from 'node:crypto'

import { DEFAULT_TZ } from './dates'
import { MarketingError } from './errors'
import { assertServerOnly } from './server-guard'

assertServerOnly('lib/marketing/env.ts')

export type EnvSource = Record<string, string | undefined>

export type Capability = 'supabase' | 'ga4' | 'ads' | 'cron'

export type MarketingEnv = {
  supabaseUrl: string | null
  supabaseSecretKey: string | null
  googleProjectId: string | null
  googleClientEmail: string | null
  googlePrivateKey: string | null
  ga4PropertyId: string | null
  adsCustomerId: string | null
  adsDeveloperToken: string | null
  adsLoginCustomerId: string | null
  timeZone: string
  cronSecret: string | null
  vercelEnv: string | null
}

type FieldSpec = {
  key: keyof MarketingEnv
  env: readonly string[]
  /** Capacidades que necesitan esta variable (las credenciales de Google las comparten GA4 y Ads). */
  capability: readonly Capability[]
  required: boolean
  validate?: (value: string) => string | null
}

const isHttpsUrl = (value: string) => /^https:\/\/[^\s]+$/i.test(value)
const isDigits = (value: string) => /^\d+$/.test(value)
const looksLikePem = (value: string) => value.includes('BEGIN') && value.includes('PRIVATE KEY')

const FIELDS: readonly FieldSpec[] = [
  {
    key: 'supabaseUrl',
    env: ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL'],
    capability: ['supabase'],
    required: true,
    validate: (value) => (isHttpsUrl(value) ? null : 'debe ser una URL https'),
  },
  {
    key: 'supabaseSecretKey',
    env: ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
    capability: ['supabase'],
    required: true,
    validate: (value) => (value.length >= 20 ? null : 'demasiado corta para ser una clave de servicio'),
  },
  {
    key: 'googleProjectId',
    env: ['GOOGLE_CLOUD_PROJECT_ID'],
    capability: ['ga4', 'ads'],
    required: false,
  },
  {
    key: 'googleClientEmail',
    env: ['GOOGLE_SERVICE_ACCOUNT_EMAIL'],
    capability: ['ga4', 'ads'],
    required: true,
    validate: (value) => (/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(value) ? null : 'no parece una cuenta de servicio'),
  },
  {
    key: 'googlePrivateKey',
    env: ['GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'],
    capability: ['ga4', 'ads'],
    required: true,
    validate: (value) => (looksLikePem(value) ? null : 'no parece una clave PEM'),
  },
  {
    key: 'ga4PropertyId',
    env: ['GA4_PROPERTY_ID'],
    capability: ['ga4'],
    required: true,
    validate: (value) => (isDigits(value) ? null : 'debe ser el ID numérico de la propiedad (no el G-XXXX)'),
  },
  {
    key: 'adsCustomerId',
    env: ['GOOGLE_ADS_CUSTOMER_ID'],
    capability: ['ads'],
    required: true,
    validate: (value) => (isDigits(value) ? null : 'debe ir sin guiones'),
  },
  {
    key: 'adsDeveloperToken',
    env: ['GOOGLE_ADS_DEVELOPER_TOKEN'],
    capability: ['ads'],
    required: true,
  },
  {
    key: 'adsLoginCustomerId',
    env: ['GOOGLE_ADS_LOGIN_CUSTOMER_ID'],
    capability: ['ads'],
    required: false,
    validate: (value) => (isDigits(value) ? null : 'debe ir sin guiones'),
  },
  {
    key: 'cronSecret',
    env: ['CRON_SECRET'],
    capability: ['cron'],
    required: true,
  },
  {
    key: 'vercelEnv',
    env: ['VERCEL_ENV'],
    capability: ['cron'],
    required: false,
  },
]

/**
 * Quita comillas envolventes y convierte los `\n` literales de un .env en saltos
 * reales. También deshace `\u005c` (barra invertida escapada), que es como llega
 * a veces la clave privada del service account al pegarla desde un JSON: el
 * resultado sería `\u005cn` en vez de un salto de línea y OpenSSL no sabría
 * decodificar la clave.
 */
export function unescapeEnvValue(value: string): string {
  let result = value.trim()
  if (
    (result.startsWith('"') && result.endsWith('"') && result.length > 1) ||
    (result.startsWith("'") && result.endsWith("'") && result.length > 1)
  ) {
    result = result.slice(1, -1)
  }
  return result
    .replace(/\\u005c/gi, '\\')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
}

function readField(source: EnvSource, spec: FieldSpec): { value: string | null; from: string | null } {
  for (const name of spec.env) {
    const raw = source[name]
    if (raw != null && raw.trim() !== '') return { value: unescapeEnvValue(raw), from: name }
  }
  return { value: null, from: null }
}

export type EnvProblem = { variable: string; reason: string }

export type EnvResolution = {
  env: MarketingEnv
  missing: string[]
  problems: EnvProblem[]
  /** Variables presentes, por capacidad (solo nombres). */
  present: string[]
}

/**
 * Resuelve el entorno sin lanzar. Útil para diagnósticos.
 */
export function resolveMarketingEnv(source: EnvSource = process.env): EnvResolution {
  // Todos los campos se inicializan a `null`: así el valor devuelto cumple el
  // tipo `MarketingEnv` y ninguna variable ausente llega como `undefined`.
  const env: MarketingEnv = {
    supabaseUrl: null,
    supabaseSecretKey: null,
    googleProjectId: null,
    googleClientEmail: null,
    googlePrivateKey: null,
    ga4PropertyId: null,
    adsCustomerId: null,
    adsDeveloperToken: null,
    adsLoginCustomerId: null,
    timeZone: DEFAULT_TZ,
    cronSecret: null,
    vercelEnv: null,
  }
  const missing: string[] = []
  const problems: EnvProblem[] = []
  const present: string[] = []

  for (const spec of FIELDS) {
    const { value, from } = readField(source, spec)
    if (value == null) {
      if (spec.required) missing.push(spec.env[0])
      continue
    }
    present.push(from ?? spec.env[0])
    const reason = spec.validate?.(value)
    if (reason) {
      problems.push({ variable: from ?? spec.env[0], reason })
      continue
    }
    ;(env as Record<string, unknown>)[spec.key] = value
  }

  const tz = source.MARKETING_TZ?.trim()
  if (tz) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz })
      env.timeZone = tz
    } catch {
      problems.push({ variable: 'MARKETING_TZ', reason: 'zona horaria desconocida' })
    }
  }

  return { env, missing, problems, present }
}

/**
 * Entorno validado para las capacidades pedidas. Lanza `CONFIG_MISSING` con los
 * NOMBRES de las variables que faltan (nunca valores).
 */
export function getMarketingEnv(
  options: { need?: readonly Capability[]; source?: EnvSource } = {},
): MarketingEnv {
  const need = options.need ?? ['supabase']
  const { env, missing, problems } = resolveMarketingEnv(options.source ?? process.env)

  const requiredFor = (capability: Capability) =>
    FIELDS.filter((spec) => spec.capability.includes(capability) && spec.required).map((spec) => spec.env[0])

  const neededNames = new Set(need.flatMap(requiredFor))
  const missingNeeded = missing.filter((name) => neededNames.has(name))

  if (missingNeeded.length > 0) {
    throw new MarketingError(
      'CONFIG_MISSING',
      `faltan variables de entorno para ${need.join(', ')}: ${missingNeeded.join(', ')}`,
      { details: { missing: missingNeeded.join(',') } },
    )
  }

  const problemNeeded = problems.filter((problem) => neededNames.has(problem.variable))
  if (problemNeeded.length > 0) {
    throw new MarketingError(
      'CONFIG_INVALID',
      `variables de entorno inválidas: ${problemNeeded
        .map((problem) => `${problem.variable} (${problem.reason})`)
        .join('; ')}`,
      { details: { invalid: problemNeeded.map((p) => p.variable).join(',') } },
    )
  }

  return env
}

/** Huella no reversible de un valor: longitud + sha256 truncado. */
export function fingerprintOf(value: string): string {
  const hash = createHash('sha256').update(value).digest('hex').slice(0, 8)
  return `len=${value.length} sha256=${hash}`
}

export type EnvReportEntry = {
  variable: string
  capability: readonly Capability[]
  present: boolean
  required: boolean
  fingerprint: string | null
}

/** Informe apto para logs/CLI: nunca incluye el valor de un secreto. */
export function describeMarketingEnv(source: EnvSource = process.env): EnvReportEntry[] {
  return FIELDS.map((spec) => {
    const { value, from } = readField(source, spec)
    // La clave privada no expone ni su huella: solo si está y cuánto mide.
    const fingerprint =
      value == null ? null : looksLikePem(value) ? `len=${value.length}` : fingerprintOf(value)
    return {
      variable: spec.env[0],
      capability: spec.capability,
      present: value != null,
      required: spec.required,
      fingerprint,
    }
  })
}
