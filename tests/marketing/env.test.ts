// @vitest-environment node
/**
 * Entorno: validación diferida por capacidad, secretos nunca expuestos y
 * lectura de ficheros `.env` con separador `:` (el `env.local` del propietario).
 */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  describeMarketingEnv,
  getMarketingEnv,
  resolveMarketingEnv,
  unescapeEnvValue,
} from '../../lib/marketing/env'
import { DEFAULT_ENV_FILES, loadEnvFiles, parseEnvFile } from '../../lib/marketing/env-file'
import { asMarketingError } from '../../lib/marketing/errors'

const FAKE_KEY = 'FAKE-SECRET-VALUE-0123456789'
const FAKE_PEM = ['-----BEGIN PRIVATE KEY-----', 'FAKEFAKEFAKE', '-----END PRIVATE KEY-----'].join('\n')

const GA4_ENV = {
  GOOGLE_CLOUD_PROJECT_ID: 'altamira-marketing',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: 'altamira-hermes@altamira-marketing.iam.gserviceaccount.com',
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: FAKE_PEM,
  GA4_PROPERTY_ID: '537600524',
}

const ADS_ENV = {
  ...GA4_ENV,
  GOOGLE_ADS_CUSTOMER_ID: '3691052546',
}

const SUPABASE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: FAKE_KEY,
}

function failure(run: () => unknown) {
  try {
    run()
  } catch (error) {
    return asMarketingError(error)
  }
  throw new Error('se esperaba un error de configuración')
}

describe('validación diferida por capacidad', () => {
  it('un dry-run de GA4 no necesita Supabase', () => {
    const env = getMarketingEnv({ need: ['ga4'], source: GA4_ENV })
    expect(env.ga4PropertyId).toBe('537600524')
    expect(env.supabaseUrl).toBeNull()
    expect(env.timeZone).toBe('Europe/Madrid')
  })

  it('sin Supabase configurado falla al pedir esa capacidad, nombrando las variables', () => {
    const error = failure(() => getMarketingEnv({ need: ['supabase'], source: GA4_ENV }))
    expect(error.code).toBe('CONFIG_MISSING')
    expect(error.message).toContain('NEXT_PUBLIC_SUPABASE_URL')
    expect(error.message).toContain('SUPABASE_SECRET_KEY')
    expect(error.message).not.toContain(FAKE_PEM)
  })

  it('Google Ads exige divisa propia: sin su ID de cliente falla solo esa capacidad', () => {
    expect(getMarketingEnv({ need: ['ga4'], source: GA4_ENV }).adsCustomerId).toBeNull()
    const error = failure(() => getMarketingEnv({ need: ['ads'], source: GA4_ENV }))
    expect(error.code).toBe('CONFIG_MISSING')
    expect(error.message).toContain('GOOGLE_ADS_CUSTOMER_ID')
    // El token de desarrollador no se exige (nivel Explorer, v26 sin token).
    expect(error.message).not.toContain('GOOGLE_ADS_DEVELOPER_TOKEN')
  })

  it('Google Ads funciona sin token de desarrollador', () => {
    const env = getMarketingEnv({ need: ['ads'], source: ADS_ENV })
    expect(env.adsCustomerId).toBe('3691052546')
    expect(env.adsDeveloperToken).toBeNull()
    // Deprecated: se declara con `required: false` y ya no se envía.
    const report = describeMarketingEnv(ADS_ENV)
    expect(report.find((entry) => entry.variable === 'GOOGLE_ADS_DEVELOPER_TOKEN')).toMatchObject({
      required: false,
      deprecated: true,
      present: false,
    })
  })

  it('una ejecución de Ads también exige las credenciales de la cuenta de servicio', () => {
    const error = failure(() =>
      getMarketingEnv({
        need: ['ads'],
        source: { GOOGLE_ADS_CUSTOMER_ID: '3691052546' },
      }),
    )
    expect(error.code).toBe('CONFIG_MISSING')
    expect(error.message).toContain('GOOGLE_SERVICE_ACCOUNT_EMAIL')
    expect(error.message).toContain('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY')
    // El ID de propiedad de GA4 solo lo necesita GA4.
    expect(error.message).not.toContain('GA4_PROPERTY_ID')
  })

  it('el cron exige CRON_SECRET', () => {
    const error = failure(() => getMarketingEnv({ need: ['cron'], source: {} }))
    expect(error.code).toBe('CONFIG_MISSING')
    expect(error.message).toContain('CRON_SECRET')
  })

  it('rechaza el ID de medición de GA4 en vez del numérico de la propiedad', () => {
    const error = failure(() =>
      getMarketingEnv({ need: ['ga4'], source: { ...GA4_ENV, GA4_PROPERTY_ID: 'G-ZLDVM6LPB4' } }),
    )
    expect(error.code).toBe('CONFIG_INVALID')
    expect(error.message).toContain('GA4_PROPERTY_ID')
  })

  it('rechaza un ID de cliente de Ads con guiones o una URL de Supabase sin https', () => {
    expect(
      failure(() => getMarketingEnv({ need: ['ads'], source: { ...ADS_ENV, GOOGLE_ADS_CUSTOMER_ID: '369-105-2546' } })).code,
    ).toBe('CONFIG_INVALID')
    expect(
      failure(() =>
        getMarketingEnv({ need: ['supabase'], source: { ...SUPABASE_ENV, NEXT_PUBLIC_SUPABASE_URL: 'http://example.com' } }),
      ).code,
    ).toBe('CONFIG_INVALID')
  })

  it('resolveMarketingEnv no lanza y enumera lo que falta', () => {
    const resolution = resolveMarketingEnv(GA4_ENV)
    expect(resolution.missing).toContain('NEXT_PUBLIC_SUPABASE_URL')
    expect(resolution.present).toContain('GA4_PROPERTY_ID')
    expect(resolution.problems).toEqual([])
  })

  it('acepta una zona horaria propia válida y rechaza una inventada', () => {
    expect(resolveMarketingEnv({ ...GA4_ENV, MARKETING_TZ: 'Atlantic/Canary' }).env.timeZone).toBe('Atlantic/Canary')
    const bad = resolveMarketingEnv({ ...GA4_ENV, MARKETING_TZ: 'Marte/Olympus' })
    expect(bad.problems.map((problem) => problem.variable)).toContain('MARKETING_TZ')
  })
})

describe('informe de entorno sin secretos', () => {
  it('nunca incluye el valor de un secreto', () => {
    const report = describeMarketingEnv({ ...ADS_ENV, ...SUPABASE_ENV })
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain(FAKE_KEY)
    expect(serialized).not.toContain('FAKEFAKEFAKE')
    const pem = report.find((entry) => entry.variable === 'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY')
    expect(pem?.fingerprint).toMatch(/^len=\d+$/)
    expect(pem?.present).toBe(true)
  })

  it('marca como ausentes las variables que no están', () => {
    const report = describeMarketingEnv(GA4_ENV)
    expect(report.find((entry) => entry.variable === 'GA4_PROPERTY_ID')?.present).toBe(true)
    expect(report.find((entry) => entry.variable === 'CRON_SECRET')?.present).toBe(false)
    expect(report.find((entry) => entry.variable === 'CRON_SECRET')?.required).toBe(true)
  })
})

describe('lectura de ficheros de entorno', () => {
  it('entiende el separador `:`, comillas, `export` y saltos literales', () => {
    const parsed = parseEnvFile(
      [
        '# comentario',
        'GA4_PROPERTY_ID:390877072',
        'GOOGLE_ADS_CUSTOMER_ID: 3691052546',
        'export SUPABASE_SECRET_KEY="abc"',
        "OTRA='def'",
        'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "linea1\\nlinea2"',
        'sin_separador',
      ].join('\n'),
    )
    expect(parsed.GA4_PROPERTY_ID).toBe('390877072')
    expect(parsed.GOOGLE_ADS_CUSTOMER_ID).toBe('3691052546')
    expect(parsed.SUPABASE_SECRET_KEY).toBe('"abc"')
    expect(parsed.OTRA).toBe("'def'")
    expect(parsed.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).toBe('"linea1\\nlinea2"')
    expect(parsed.sin_separador).toBeUndefined()
    expect(unescapeEnvValue(parsed.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY)).toBe('linea1\nlinea2')
    expect(unescapeEnvValue(parsed.SUPABASE_SECRET_KEY)).toBe('abc')
  })

  it('reconstruye un PEM pegado desde un JSON (saltos como `\\u005cn`)', () => {
    const escaped = '-----BEGIN PRIVATE KEY-----\\u005cnMIIEvQIBADAN\\u005cn-----END PRIVATE KEY-----'
    const pem = unescapeEnvValue(escaped)
    expect(pem.split('\n')).toEqual(['-----BEGIN PRIVATE KEY-----', 'MIIEvQIBADAN', '-----END PRIVATE KEY-----'])
    expect(pem).not.toContain('u005c')

    // El PEM también puede llegar con `\n` normales o entre comillas.
    expect(unescapeEnvValue('"a\\nb"')).toBe('a\nb')
    expect(unescapeEnvValue("'a\\nb'")).toBe('a\nb')

    // Y el entorno lo entrega ya listo para OpenSSL.
    const env = getMarketingEnv({
      need: ['ga4'],
      source: { ...GA4_ENV, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: escaped },
    })
    expect(env.googlePrivateKey?.split('\n')).toHaveLength(3)
  })

  it('prioriza .env.local sobre .env y avisa de los conflictos sin exponer valores', () => {
    const dir = mkdtempSync(join(tmpdir(), 'marketing-env-'))
    // `env.local` (sin punto, con `:`) tiene menos precedencia que `.env.local`.
    writeFileSync(join(dir, 'env.local'), 'GA4_PROPERTY_ID:390877072\nGOOGLE_ADS_CUSTOMER_ID:3691052546\n')
    writeFileSync(
      join(dir, '.env.local'),
      'GA4_PROPERTY_ID=537600524\nGOOGLE_ADS_CUSTOMER_ID=3691052546\nNEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co\n',
    )
    writeFileSync(join(dir, '.env'), 'GA4_PROPERTY_ID:000000000\n')

    const target: Record<string, string | undefined> = { GA4_PROPERTY_ID: '111111111' }
    const loaded = loadEnvFiles({ cwd: dir, files: DEFAULT_ENV_FILES, target })

    // `.env.local` se lee antes que `.env`: gana en la precedencia.
    expect(loaded.precedence).toEqual([...DEFAULT_ENV_FILES])
    expect(loaded.files.map((file) => file.file)).toEqual(['.env.local', 'env.local', '.env'])
    expect(loaded.files[0].keys).toEqual(['GOOGLE_ADS_CUSTOMER_ID', 'NEXT_PUBLIC_SUPABASE_URL'])
    // `process.env` nunca se sobrescribe; el resto lo aporta el primer fichero.
    expect(target.GA4_PROPERTY_ID).toBe('111111111')
    expect(target.GOOGLE_ADS_CUSTOMER_ID).toBe('3691052546')
    expect(target.NEXT_PUBLIC_SUPABASE_URL).toBe('https://example.supabase.co')

    // El conflicto se declara por nombre de variable y de fichero, sin valores.
    expect(loaded.conflicts).toEqual([{ variable: 'GA4_PROPERTY_ID', files: ['.env.local', 'env.local', '.env'] }])
    const serialized = JSON.stringify(loaded)
    expect(serialized).not.toContain('3691052546')
    expect(serialized).not.toContain('537600524')
    expect(serialized).not.toContain('example.supabase.co')
  })
})
