// @vitest-environment node
/**
 * Orquestación de importación: parser de la CLI, resolución del rango de días,
 * simulación, reanudación y las ventanas del cron (3 días GA4 / 7 días Ads).
 */

import { afterAll, describe, expect, it } from 'vitest'

import {
  DEFAULT_CONCURRENCY,
  MAX_DAYS_PER_RUN,
  formatUsage,
  parseBackfillArgs,
  resolveRange,
  runBackfill,
  runIncremental,
  type BackfillArgs,
} from '../../lib/marketing/backfill'
import { DATASETS, type DataSource, type DatasetName } from '../../lib/marketing/datasets'
import type { MarketingEnv } from '../../lib/marketing/env'
import { asMarketingError } from '../../lib/marketing/errors'
import { createMemoryLogger } from '../../lib/marketing/logger'
import type { Runtime } from '../../lib/marketing/runtime'
import type { DatasetFetcher, FetchedDataset } from '../../lib/marketing/sync'
import { summarizeDataset } from '../../lib/marketing/summary'
import { SOURCE_SELECTOR_HELP } from '../../lib/marketing/datasets'
import { createHarness, type Harness } from './helpers/pglite'

const ACCOUNT = '537600524'
const NOW = new Date('2026-05-10T09:00:00Z') // 11:00 en Madrid
const TZ = 'Europe/Madrid'

function failure(run: () => unknown) {
  try {
    run()
  } catch (error) {
    return asMarketingError(error)
  }
  throw new Error('se esperaba un error de configuración')
}

describe('parseBackfillArgs', () => {
  it('toma los valores por defecto y admite `--flag valor` y `--flag=valor`', () => {
    const args = parseBackfillArgs(['--source=ga4', '--from', '2026-05-01', '--to=yesterday'], NOW)
    expect(args.source).toBe('ga4')
    expect(args.from).toBe('2026-05-01')
    expect(args.to).toBe('yesterday')
    expect(args.datasets).toEqual([])
    expect(args.concurrency).toBe(DEFAULT_CONCURRENCY)
    expect(args.dryRun).toBe(false)
    expect(args.resume).toBe(false)
    expect(args.force).toBe(false)
    expect(args.timeZone).toBeNull()
  })

  it('--days=N equivale a los últimos N días cerrados', () => {
    const args = parseBackfillArgs(['--days=3'], NOW)
    expect(args.from).toBe('2026-05-07')
    expect(args.to).toBe('yesterday')
    expect(resolveRange({ from: args.from, to: args.to, timeZone: TZ, now: NOW }).days).toEqual([
      '2026-05-07',
      '2026-05-08',
      '2026-05-09',
    ])
  })

  it('acumula --dataset y rechaza uno desconocido', () => {
    const args = parseBackfillArgs(['--from=2026-05-01', '--dataset=ga4_pages', '--dataset=ads_terms'], NOW)
    expect(args.datasets).toEqual(['ga4_pages', 'ads_terms'])
    expect(failure(() => parseBackfillArgs(['--from=2026-05-01', '--dataset=no_existe'], NOW)).message).toContain(
      'desconocido',
    )
  })

  it('reconoce los modificadores de ejecución', () => {
    const args = parseBackfillArgs(
      ['--from=2026-05-01', '--resume', '--force', '--dry-run', '--strict-totals', '--verbose', '--concurrency=5', '--batch-size=10', '--tz=Atlantic/Canary'],
      NOW,
    )
    expect(args).toMatchObject({
      resume: true,
      force: true,
      dryRun: true,
      strictTotals: true,
      verbose: true,
      concurrency: 5,
      batchSize: 10,
      timeZone: 'Atlantic/Canary',
    })
  })

  it('falla con opciones inválidas, sin --from o con números no positivos', () => {
    expect(failure(() => parseBackfillArgs([], NOW)).message).toContain('falta --from')
    expect(failure(() => parseBackfillArgs(['--from=2026-05-01', '--inventada'], NOW)).message).toContain(
      'no reconocida',
    )
    expect(failure(() => parseBackfillArgs(['--days=0'], NOW)).message).toContain('positivo')
    expect(failure(() => parseBackfillArgs(['--from=2026-05-01', '--concurrency=abc'], NOW)).message).toContain(
      'positivo',
    )
  })

  it('--help no exige --from y describe los comandos esperados', () => {
    expect(parseBackfillArgs(['--help'], NOW).help).toBe(true)
    const usage = formatUsage()
    expect(usage).toContain(`--source=${SOURCE_SELECTOR_HELP}`)
    expect(usage).toContain('npm run marketing:backfill -- --source=ga4 --from=2026-05-01 --to=yesterday --dry-run')
    expect(usage).toContain('--resume')
    expect(usage).toContain('--force')
  })
})

describe('resolveRange', () => {
  it('descarta los días futuros', () => {
    const range = resolveRange({ from: '2026-05-08', to: '2026-05-12', timeZone: TZ, now: NOW })
    expect(range.days).toEqual(['2026-05-08', '2026-05-09', '2026-05-10'])
    expect(range.skippedFuture).toEqual(['2026-05-11', '2026-05-12'])
  })

  it('rechaza un rango invertido, mal formado o demasiado amplio', () => {
    expect(failure(() => resolveRange({ from: '2026-05-10', to: '2026-05-01', timeZone: TZ, now: NOW })).message).toContain(
      'vacío',
    )
    expect(failure(() => resolveRange({ from: '01/05/2026', to: '2026-05-10', timeZone: TZ, now: NOW })).message).toContain(
      'YYYY-MM-DD',
    )
    expect(
      failure(() => resolveRange({ from: '2020-01-01', to: '2026-05-10', timeZone: TZ, now: NOW })).message,
    ).toContain(`máximo ${MAX_DAYS_PER_RUN}`)
  })
})

function fakeRuntime(harness: Harness | null, fetcher: DatasetFetcher, over: Partial<Runtime> = {}): Runtime {
  const env: MarketingEnv = {
    supabaseUrl: null,
    supabaseSecretKey: null,
    googleProjectId: 'altamira-marketing',
    googleClientEmail: 'altamira-hermes@altamira-marketing.iam.gserviceaccount.com',
    googlePrivateKey: null,
    ga4PropertyId: '537600524',
    adsCustomerId: '3691052546',
    adsDeveloperToken: null,
    adsLoginCustomerId: null,
    timeZone: TZ,
    cronSecret: null,
    vercelEnv: null,
  }
  return {
    env,
    db: harness ? harness.client : null,
    logger: createMemoryLogger(),
    timeZone: TZ,
    dryRun: false,
    fetcherFor: () => fetcher,
    accountIdFor: () => ACCOUNT,
    summaryOf: (dataset, rows) => summarizeDataset(dataset, rows),
    describe: () => [],
    ...over,
  }
}

const emptyFetcher: DatasetFetcher = {
  async preflight(descriptor) {
    return descriptor.requiresCurrency ? { currency: 'EUR', timeZone: TZ } : {}
  },
  async fetch(): Promise<FetchedDataset> {
    return { rows: [] }
  },
}

function args(over: Partial<BackfillArgs> = {}): BackfillArgs {
  return {
    source: 'ga4',
    from: '2026-05-01',
    to: '2026-05-02',
    datasets: ['ga4_pages'],
    resume: false,
    force: false,
    dryRun: false,
    strictTotals: false,
    concurrency: DEFAULT_CONCURRENCY,
    batchSize: null,
    timeZone: null,
    verbose: false,
    summary: false,
    help: false,
    ...over,
  }
}

describe('runBackfill', () => {
  it('una tarea por día y dataset, y publica cada una', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = {
      async fetch(descriptor) {
        if (descriptor.dataset === 'ga4_totals') {
          return {
            rows: [
              {
                sessions: '10',
                active_users: '8',
                new_users: '5',
                engaged_sessions: '6',
                views: '20',
                key_events: '2.00000000',
              },
            ],
          }
        }
        return { rows: [{ page_path: '/', views: '3', active_users: '2' }] }
      },
    }
    const summary = await runBackfill({
      runtime: fakeRuntime(harness, fetcher),
      args: args({ datasets: ['ga4_pages', 'ga4_totals'] }),
      now: NOW,
    })

    expect(summary.days).toBe(2)
    expect(summary.results).toHaveLength(4)
    expect(summary.byStatus.success).toBe(4)
    expect(summary.rows).toBe(4)
    expect(summary.ok).toBe(true)
    expect(summary.failures).toEqual([])
    expect(await harness.rows('select id from public.mkt_runs')).toHaveLength(4)
  })

  it('omite los días futuros y lo registra', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const logger = createMemoryLogger()
    const summary = await runBackfill({
      runtime: fakeRuntime(harness, emptyFetcher, { logger }),
      args: args({ from: '2026-05-09', to: '2026-05-12' }),
      now: NOW,
      logger,
    })

    expect(summary.days).toBe(2)
    expect(summary.skippedFuture).toEqual(['2026-05-11', '2026-05-12'])
    expect(logger.lines.some((line) => line.message.includes('días futuros'))).toBe(true)
  })

  it('--dry-run no crea runs', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const summary = await runBackfill({
      runtime: fakeRuntime(harness, emptyFetcher),
      args: args({ dryRun: true }),
      now: NOW,
    })

    expect(summary.byStatus['dry-run']).toBe(2)
    expect(summary.ok).toBe(true)
    expect(await harness.rows('select id from public.mkt_runs')).toHaveLength(0)
  })

  it('--resume no repite lo ya publicado', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    await runBackfill({ runtime: fakeRuntime(harness, emptyFetcher), args: args(), now: NOW })
    const second = await runBackfill({
      runtime: fakeRuntime(harness, emptyFetcher),
      args: args({ resume: true }),
      now: NOW,
    })

    expect(second.byStatus.skipped).toBe(2)
    expect(await harness.rows('select id from public.mkt_runs')).toHaveLength(2)
  })

  it('un dataset con fallo no invalida el resto y marca ok=false', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = {
      async fetch(descriptor) {
        if (descriptor.dataset === 'ga4_events') throw new Error('la API devolvió un 500')
        return { rows: [{ page_path: '/', views: '1', active_users: '1' }] }
      },
    }
    const summary = await runBackfill({
      runtime: fakeRuntime(harness, fetcher),
      args: args({ datasets: ['ga4_pages', 'ga4_events'] }),
      now: NOW,
    })

    expect(summary.byStatus.success).toBe(2)
    expect(summary.byStatus.error).toBe(2)
    expect(summary.failures).toHaveLength(2)
    expect(summary.ok).toBe(false)
  })

  it('un error de configuración sí aborta la ejecución', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    await expect(
      runBackfill({
        runtime: fakeRuntime(harness, emptyFetcher, { accountIdFor: () => 'ga4_390877072' }),
        args: args(),
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: 'CONFIG_INVALID' })
  })

  it('sin cliente de base de datos no escribe nada (queda en simulación)', async () => {
    const summary = await runBackfill({ runtime: fakeRuntime(null, emptyFetcher), args: args(), now: NOW })
    expect(summary.byStatus['dry-run']).toBe(2)
    expect(summary.results.every((result) => result.runId === null)).toBe(true)
  })
})

describe('runIncremental (ventana diaria)', () => {
  it('relee 3 días cerrados de GA4 y 7 de Ads', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const seen: Array<{ dataset: DatasetName; day: string }> = []
    const fetcher: DatasetFetcher = {
      async preflight(descriptor) {
        return descriptor.requiresCurrency ? { currency: 'EUR', timeZone: TZ } : {}
      },
      async fetch(descriptor, day) {
        seen.push({ dataset: descriptor.dataset, day })
        return { rows: [] }
      },
    }

    const summaries = await runIncremental({ runtime: fakeRuntime(harness, fetcher), now: NOW })

    expect(summaries).toHaveLength(2)
    expect(summaries[0].source).toBe('ga4')
    expect(summaries[1].source).toBe('google_ads')
    expect(summaries[0].days).toBe(3)
    expect(summaries[1].days).toBe(7)

    const daysOf = (source: DataSource) =>
      Array.from(new Set(seen.filter((entry) => DATASETS[entry.dataset].source === source).map((entry) => entry.day)))
    expect(daysOf('ga4')).toEqual(['2026-05-07', '2026-05-08', '2026-05-09'])
    expect(daysOf('google_ads')).toEqual([
      '2026-05-03',
      '2026-05-04',
      '2026-05-05',
      '2026-05-06',
      '2026-05-07',
      '2026-05-08',
      '2026-05-09',
    ])
    expect(summaries.every((summary) => summary.ok)).toBe(true)
  })
})

describe('runIncremental a través del cambio de horario (DST)', () => {
  /**
   * La ventana diaria debe releer exactamente los últimos 3 días cerrados de
   * GA4 y 7 de Ads aunque el cron caiga a caballo del cambio de horario. El
   * cron corre siempre en UTC (`15 4 * * *`); en Madrid eso son las 05:15 en
   * invierno y las 06:15 en verano, pero el día local (y por tanto el rango)
   * no puede desplazarse un día.
   */
  const windowDays = async (now: Date) => {
    const harness = await createHarness()
    const seen: Array<{ dataset: DatasetName; day: string }> = []
    const fetcher: DatasetFetcher = {
      async preflight(descriptor) {
        return descriptor.requiresCurrency ? { currency: 'EUR', timeZone: TZ } : {}
      },
      async fetch(descriptor, day) {
        seen.push({ dataset: descriptor.dataset, day })
        return { rows: [] }
      },
    }
    const summaries = await runIncremental({ runtime: fakeRuntime(harness, fetcher), now })
    await harness.close()
    const daysOf = (source: DataSource) =>
      Array.from(new Set(seen.filter((entry) => DATASETS[entry.dataset].source === source).map((entry) => entry.day)))
    return { summaries, ga4: daysOf('ga4'), ads: daysOf('google_ads') }
  }

  it('adelanto de marzo (2026-03-29): el 29 corre a las 06:15 locales y relee 3/7 días', async () => {
    // 04:15 UTC del 29 de marzo = 06:15 CEST del 29 (el adelanto fue a las 02:00).
    const { summaries, ga4, ads } = await windowDays(new Date('2026-03-29T04:15:00Z'))

    expect(summaries.map((summary) => summary.days)).toEqual([3, 7])
    expect(summaries.every((summary) => summary.ok)).toBe(true)
    expect(ga4).toEqual(['2026-03-26', '2026-03-27', '2026-03-28'])
    expect(ads).toEqual([
      '2026-03-22',
      '2026-03-23',
      '2026-03-24',
      '2026-03-25',
      '2026-03-26',
      '2026-03-27',
      '2026-03-28',
    ])
  })

  it('atraso de octubre (2026-10-25): el 25 corre a las 05:15 locales y relee 3/7 días', async () => {
    // 04:15 UTC del 25 de octubre = 05:15 CET del 25 (el atraso fue a la 01:00 UTC).
    const { summaries, ga4, ads } = await windowDays(new Date('2026-10-25T04:15:00Z'))

    expect(summaries.map((summary) => summary.days)).toEqual([3, 7])
    expect(summaries.every((summary) => summary.ok)).toBe(true)
    expect(ga4).toEqual(['2026-10-22', '2026-10-23', '2026-10-24'])
    expect(ads).toEqual([
      '2026-10-18',
      '2026-10-19',
      '2026-10-20',
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
    ])
  })

  it('la víspera del cambio (madrugada UTC) tampoco desplaza el día local', async () => {
    // 00:30 UTC del 29 de marzo ya es 02:30 locales del 29: la ventana sigue
    // terminando en el 28, no en el 27.
    const { ga4 } = await windowDays(new Date('2026-03-29T00:30:00Z'))
    expect(ga4).toEqual(['2026-03-26', '2026-03-27', '2026-03-28'])
  })
})
