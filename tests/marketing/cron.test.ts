// @vitest-environment node
/**
 * Puerta del cron: secreto en tiempo constante, solo producción, ventana de
 * 05:15 Europe/Madrid y ventana de relectura de datos.
 */

import { describe, expect, it } from 'vitest'

import { ADS_DAYS, CRON_HOUR, CRON_TIME_ZONE, GA4_DAYS, evaluateCronGate, readProvidedSecret, secretMatches } from '../../lib/marketing/cron'
import { createMemoryLogger } from '../../lib/marketing/logger'
import { runCronSync } from '../../lib/marketing/cron'
import type { MarketingEnv } from '../../lib/marketing/env'
import type { Runtime } from '../../lib/marketing/runtime'
import type { DatasetFetcher } from '../../lib/marketing/sync'
import { createHarness } from './helpers/pglite'

const SECRET = 'secreto-de-prueba-0123456789'
const PROD = { secret: SECRET, providedSecret: SECRET, vercelEnv: 'production', allowOverride: true }

/** 05:15 en Madrid: 03:15 UTC en verano, 04:15 UTC en invierno. */
const AT_CRON_HOUR = new Date('2026-07-01T03:15:00Z')
const OTHER_HOUR = new Date('2026-07-01T09:15:00Z')

describe('secretMatches', () => {
  it('compara sin filtrar contenido ni longitud', () => {
    expect(secretMatches(SECRET, SECRET)).toBe(true)
    expect(secretMatches('otro', SECRET)).toBe(false)
    expect(secretMatches('', SECRET)).toBe(false)
    expect(secretMatches(null, SECRET)).toBe(false)
    expect(secretMatches(undefined, SECRET)).toBe(false)
    expect(secretMatches(SECRET, `${SECRET}x`)).toBe(false)
  })
})

describe('readProvidedSecret', () => {
  it('acepta `Authorization: Bearer` (Vercel) y `x-cron-secret`', () => {
    expect(readProvidedSecret(new Headers({ authorization: `Bearer ${SECRET}` }))).toBe(SECRET)
    expect(readProvidedSecret(new Headers({ authorization: `bearer ${SECRET}` }))).toBe(SECRET)
    expect(readProvidedSecret(new Headers({ 'x-cron-secret': SECRET }))).toBe(SECRET)
    expect(readProvidedSecret(new Headers({}))).toBeNull()
    expect(readProvidedSecret(new Headers({ authorization: 'Basic abc' }))).toBeNull()
  })
})

describe('evaluateCronGate', () => {
  it('sin CRON_SECRET configurado responde 500', () => {
    expect(evaluateCronGate({ secret: null, providedSecret: SECRET })).toEqual({
      ok: false,
      status: 500,
      error: 'CRON_SECRET no configurado',
    })
  })

  it('con un secreto distinto responde 401', () => {
    const decision = evaluateCronGate({ secret: SECRET, providedSecret: 'otro', vercelEnv: 'production' })
    expect(decision).toMatchObject({ ok: false, status: 401 })
  })

  it('fuera de producción responde 403 salvo con la excepción local', () => {
    expect(evaluateCronGate({ secret: SECRET, providedSecret: SECRET, vercelEnv: 'preview' })).toMatchObject({
      ok: false,
      status: 403,
    })
    expect(
      evaluateCronGate({ secret: SECRET, providedSecret: SECRET, vercelEnv: null, allowOverride: true }),
    ).toMatchObject({ ok: true, skipped: false })
  })

  it('la doble programación UTC solo actúa a las 05:15 de Madrid', () => {
    const expected = evaluateCronGate({
      secret: SECRET,
      providedSecret: SECRET,
      vercelEnv: 'production',
      now: AT_CRON_HOUR,
    })
    expect(expected).toEqual({ ok: true, skipped: false })

    const early = evaluateCronGate({
      secret: SECRET,
      providedSecret: SECRET,
      vercelEnv: 'production',
      now: OTHER_HOUR,
    })
    expect(early).toMatchObject({ ok: true, skipped: true })
    expect(early.ok && early.skipped && early.reason).toContain(`05:15 ${CRON_TIME_ZONE}`)

    expect(CRON_HOUR).toBe(5)
    expect(CRON_TIME_ZONE).toBe('Europe/Madrid')
  })

  it('en invierno la hora UTC cambia pero la local no', () => {
    expect(
      evaluateCronGate({
        secret: SECRET,
        providedSecret: SECRET,
        vercelEnv: 'production',
        now: new Date('2026-01-15T04:15:00Z'),
      }),
    ).toEqual({ ok: true, skipped: false })
    expect(
      evaluateCronGate({
        secret: SECRET,
        providedSecret: SECRET,
        vercelEnv: 'production',
        now: new Date('2026-01-15T03:15:00Z'),
      }),
    ).toMatchObject({ ok: true, skipped: true })
  })
})

describe('runCronSync', () => {
  it('relee las ventanas de 3 y 7 días y publica en Supabase (PGlite)', async () => {
    const harness = await createHarness()

    const env: MarketingEnv = {
      supabaseUrl: 'https://example.supabase.co',
      supabaseSecretKey: 'clave-de-prueba',
      googleProjectId: 'altamira-marketing',
      googleClientEmail: 'altamira-hermes@altamira-marketing.iam.gserviceaccount.com',
      googlePrivateKey: null,
      ga4PropertyId: '390877072',
      adsCustomerId: '3691052546',
      adsDeveloperToken: 'token-de-prueba',
      adsLoginCustomerId: null,
      timeZone: 'Europe/Madrid',
      cronSecret: SECRET,
      vercelEnv: 'production',
    }

    const fetcher: DatasetFetcher = {
      async preflight(descriptor) {
        return descriptor.requiresCurrency ? { currency: 'EUR', timeZone: 'Europe/Madrid' } : {}
      },
      async fetch() {
        return { rows: [] }
      },
    }

    const runtime: Runtime = {
      env,
      db: harness.client,
      logger: createMemoryLogger(),
      timeZone: 'Europe/Madrid',
      dryRun: false,
      fetcherFor: () => fetcher,
      accountIdFor: (source) => (source === 'ga4' ? '390877072' : '3691052546'),
      describe: () => [],
    }

    const summaries = await runCronSync({ runtime, now: new Date('2026-07-01T03:15:00Z') })
    await harness.close()

    expect(GA4_DAYS).toBe(3)
    expect(ADS_DAYS).toBe(7)
    expect(summaries.map((summary) => summary.days)).toEqual([3, 7])
    expect(summaries.every((summary) => summary.ok)).toBe(true)
    expect(summaries[0].results).toHaveLength(3 * summaries[0].datasets.length)
  })
})
