// @vitest-environment node
/**
 * Cron de sincronización: ventana de relectura (3 días GA4 / 7 Ads, respetando
 * el cambio de horario) y concurrencia. Desde la migración a Vercel Schedules
 * el endpoint es una función privada, así que la autenticación por secreto ya
 * no vive aquí (véase `tests/marketing/schedules-config.test.ts`).
 */

import { describe, expect, it } from 'vitest'

import { ADS_DAYS, GA4_DAYS, runCronSync } from '../../lib/marketing/cron'
import { createMemoryLogger } from '../../lib/marketing/logger'
import type { MarketingEnv } from '../../lib/marketing/env'
import type { Runtime } from '../../lib/marketing/runtime'
import type { DatasetFetcher } from '../../lib/marketing/sync'
import { createHarness } from './helpers/pglite'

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
  }
}
