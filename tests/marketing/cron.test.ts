// @vitest-environment node
/**
 * Puerta del cron: secreto en tiempo constante, solo producción, sin exigir la
 * hora local (una única ejecución diaria en UTC) y ventana de relectura.
 */

import { describe, expect, it } from 'vitest'

import {
  ADS_DAYS,
  GA4_DAYS,
  evaluateCronGate,
  readProvidedSecret,
  runCronSync,
  secretMatches,
} from '../../lib/marketing/cron'
import { createMemoryLogger } from '../../lib/marketing/logger'
import type { MarketingEnv } from '../../lib/marketing/env'
import type { Runtime } from '../../lib/marketing/runtime'
import type { DatasetFetcher } from '../../lib/marketing/sync'
import { createHarness } from './helpers/pglite'

const SECRET = 'secreto-de-prueba-0123456789'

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
    expect(readProvidedSecret(new Headers({ x_cron_secret: SECRET }))).toBeNull()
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
    ).toEqual({ ok: true, skipped: false })
  })

  it('en producción y con el secreto correcto deja pasar, sin mirar la hora', () => {
    // Una única ejecución diaria (`15 4 * * *`): no hay comprobación de hora
    // local, así que ni el cambio de horario ni un reintento con retraso se
    // descartan, y la puerta no devuelve ninguna razón de omisión.
    const decision = evaluateCronGate({ secret: SECRET, providedSecret: SECRET, vercelEnv: 'production' })
    expect(decision).toEqual({ ok: true, skipped: false })
    expect(decision).not.toHaveProperty('reason')
  })

  it('Preview (VERCEL_ENV=preview) queda bloqueado con 403 aunque el secreto sea correcto', () => {
    // Es la primera barrera del endpoint: si no pasa la puerta, no se construye
    // el runtime y nunca se llega a crear el cliente de Supabase (service_role),
    // así que un despliegue de Preview no puede escribir en la base real.
    expect(
      evaluateCronGate({ secret: SECRET, providedSecret: SECRET, vercelEnv: 'preview' }),
    ).toEqual({ ok: false, status: 403, error: 'solo se ejecuta en producción' })
    // Con la excepción local explícita sí pasa (uso manual controlado); por
    // defecto `MARKETING_CRON_ALLOW_LOCAL` no está definida → `allowOverride`
    // llega como `false`/undefined y Preview sigue bloqueado.
    expect(evaluateCronGate({ secret: SECRET, providedSecret: SECRET, vercelEnv: 'preview', allowOverride: false })).toMatchObject(
      { ok: false, status: 403 },
    )
    expect(evaluateCronGate({ secret: SECRET, providedSecret: SECRET, vercelEnv: 'development' })).toMatchObject({
      ok: false,
      status: 403,
    })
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
      ga4PropertyId: '537600524',
      adsCustomerId: '3691052546',
      adsDeveloperToken: null,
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
      accountIdFor: (source) => (source === 'ga4' ? '537600524' : '3691052546'),
      summaryOf: () => ({
        dataset: 'ga4_totals',
        rows: 0,
        totals: {},
        primaryMetric: null,
        breakdownDimension: null,
        breakdown: [],
        omittedGroups: 0,
      }),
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

  it('relee la ventana correcta (3/7) cuando el cron cae en el cambio de horario', async () => {
    const harness = await createHarness()
    const seen: Array<{ dataset: string; day: string }> = []
    const fetcher: DatasetFetcher = {
      async preflight(descriptor) {
        return descriptor.requiresCurrency ? { currency: 'EUR', timeZone: 'Europe/Madrid' } : {}
      },
      async fetch(descriptor, day) {
        seen.push({ dataset: descriptor.dataset, day })
        return { rows: [] }
      },
    }
    const runtime: Runtime = {
      env: envFor(),
      db: harness.client,
      logger: createMemoryLogger(),
      timeZone: 'Europe/Madrid',
      dryRun: false,
      fetcherFor: () => fetcher,
      accountIdFor: (source) => (source === 'ga4' ? '537600524' : '3691052546'),
      summaryOf: () => ({
        dataset: 'ga4_totals',
        rows: 0,
        totals: {},
        primaryMetric: null,
        breakdownDimension: null,
        breakdown: [],
        omittedGroups: 0,
      }),
      describe: () => [],
    }

    // 04:15 UTC = 06:15 locales del 29 (adelanto) y 05:15 locales del 25 (atraso).
    const spring = await runCronSync({ runtime, now: new Date('2026-03-29T04:15:00Z') })
    const autumn = await runCronSync({ runtime, now: new Date('2026-10-25T04:15:00Z') })
    await harness.close()

    expect(spring.map((summary) => summary.days)).toEqual([3, 7])
    expect(autumn.map((summary) => summary.days)).toEqual([3, 7])

    const ga4Days = Array.from(new Set(seen.filter((entry) => entry.dataset.startsWith('ga4_')).map((entry) => entry.day)))
    const adsDays = Array.from(new Set(seen.filter((entry) => entry.dataset.startsWith('ads_')).map((entry) => entry.day)))
    // Las dos ejecuciones releen los 3+7 días; el conjunto global cubre ambos cambios de horario.
    expect(ga4Days).toEqual(
      expect.arrayContaining(['2026-03-26', '2026-03-27', '2026-03-28', '2026-10-22', '2026-10-23', '2026-10-24']),
    )
    expect(adsDays).toEqual(
      expect.arrayContaining(['2026-03-22', '2026-03-28', '2026-10-18', '2026-10-24']),
    )
  })

  it('dos ejecuciones simultáneas no dejan dos versiones vigentes para el mismo día', async () => {
    const harness = await createHarness()
    const makeRuntime = (): Runtime => ({
      env: envFor(),
      db: harness.client,
      logger: createMemoryLogger(),
      timeZone: 'Europe/Madrid',
      dryRun: false,
      fetcherFor: () => ({ fetch: async () => ({ rows: [] }) }),
      accountIdFor: (source) => (source === 'ga4' ? '537600524' : '3691052546'),
      summaryOf: () => ({
        dataset: 'ga4_totals',
        rows: 0,
        totals: {},
        primaryMetric: null,
        breakdownDimension: null,
        breakdown: [],
        omittedGroups: 0,
      }),
      describe: () => [],
    })

    const now = new Date('2026-07-01T03:15:00Z')
    await Promise.all([runCronSync({ runtime: makeRuntime(), now }), runCronSync({ runtime: makeRuntime(), now })])

    const duplicates = await harness.rows<{ n: number }>(
      `select count(*)::int as n from (
         select 1 from public.mkt_runs where is_current group by dataset, account_id, day having count(*) > 1
       ) t`,
    )
    await harness.close()
    // El contrato (bloqueo consultivo + índice único `mkt_current` + STALE_RUN)
    // garantiza una sola versión vigente por (dataset, cuenta, día).
    expect(Number(duplicates[0].n)).toBe(0)
  })
})

function envFor(): MarketingEnv {
  return {
    supabaseUrl: 'https://example.supabase.co',
    supabaseSecretKey: 'clave-de-prueba',
    googleProjectId: 'altamira-marketing',
    googleClientEmail: 'altamira-hermes@altamira-marketing.iam.gserviceaccount.com',
    googlePrivateKey: null,
    ga4PropertyId: '537600524',
    adsCustomerId: '3691052546',
    adsDeveloperToken: null,
    adsLoginCustomerId: null,
    timeZone: 'Europe/Madrid',
    cronSecret: SECRET,
    vercelEnv: 'production',
  }
}
