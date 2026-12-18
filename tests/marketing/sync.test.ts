// @vitest-environment node
/**
 * Sincronización contra el contrato real (PGlite): publicación atómica,
 * deduplicación, `REVIEW_EMPTY`, `STALE_RUN`, cierres parciales, concurrencia,
 * simulación y reanudación.
 */

import { afterAll, describe, expect, it } from 'vitest'

import { DATASETS } from '../../lib/marketing/datasets'
import { createMemoryLogger } from '../../lib/marketing/logger'
import { syncDataset, type DatasetFetcher, type SyncContext } from '../../lib/marketing/sync'
import { createHarness, type Harness } from './helpers/pglite'

const ACCOUNT = '390877072'
const DAY = '2026-05-01'

const totalsRow = (over: Record<string, unknown> = {}) => ({
  sessions: '10',
  active_users: '8',
  new_users: '5',
  engaged_sessions: '6',
  views: '20',
  key_events: '2',
  ...over,
})

const pageRow = (path: string, views: string, over: Record<string, unknown> = {}) => ({
  page_path: path,
  views,
  active_users: '3',
  ...over,
})

function context(harness: Harness, fetcher: DatasetFetcher, over: Partial<SyncContext> = {}): SyncContext {
  return {
    db: harness.client,
    fetcher,
    accountIdFor: () => ACCOUNT,
    timeZone: 'Europe/Madrid',
    logger: createMemoryLogger(),
    ...over,
  }
}

async function runsOf(harness: Harness, dataset = 'ga4_totals') {
  return harness.rows<{ id: number; status: string; is_current: boolean; row_count: number; error_code: string | null }>(
    `select id, status, is_current, row_count, error_code from public.mkt_runs
      where dataset = $1 order by id`,
    [dataset],
  )
}

/** PGlite devuelve las columnas `date` como `Date`: se comparan como YYYY-MM-DD. */
const asDay = (value: unknown): string =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)

describe('syncDataset: camino feliz', () => {
  it('crea el run, escribe, publica y deja una única versión vigente', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = { fetch: async () => ({ rows: [totalsRow()] }) }
    const result = await syncDataset(context(harness, fetcher), DATASETS.ga4_totals, DAY)

    expect(result.status).toBe('success')
    expect(result.rows).toBe(1)
    expect(result.written).toBe(1)
    expect(result.runId).not.toBeNull()

    const runs = await runsOf(harness)
    expect(runs).toHaveLength(1)
    expect(runs[0].status).toBe('success')
    expect(runs[0].is_current).toBe(true)
    expect(Number(runs[0].row_count)).toBe(1)

    const view = await harness.rows<{ day: string; account_id: string; sessions: string }>(
      'select day, account_id, sessions from public.mkt_v_ga4_totals',
    )
    expect(view).toHaveLength(1)
    expect(view[0].account_id).toBe(ACCOUNT)
    expect(asDay(view[0].day)).toBe('2026-05-01')
    expect(Number(view[0].sessions)).toBe(10)
  })

  it('nunca envía la columna generada `dataset`', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const sent: Array<Record<string, unknown>> = []
    const db = {
      ...harness.client,
      upsertRows: async (table: Parameters<Harness['client']['upsertRows']>[0], rows: readonly Record<string, unknown>[], onConflict: string) => {
        sent.push(...rows)
        return harness.client.upsertRows(table, rows, onConflict)
      },
    }
    const fetcher: DatasetFetcher = { fetch: async () => ({ rows: [{ ...totalsRow(), dataset: 'ga4_totals' }] }) }
    const result = await syncDataset({ ...context(harness, fetcher), db }, DATASETS.ga4_totals, DAY)

    expect(result.status).toBe('success')
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('dataset')
    expect(sent[0].run_id).toBe(result.runId)
  })

  it('agrupa por clave primaria sumando las métricas repetidas', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = {
      fetch: async () => ({ rows: [pageRow('/', '10'), pageRow('/', '5'), pageRow('/contacto', '7')] }),
    }
    const result = await syncDataset(context(harness, fetcher), DATASETS.ga4_pages, DAY)

    expect(result.status).toBe('success')
    expect(result.rows).toBe(2)
    expect(result.duplicates).toBe(1)

    const rows = await harness.rows<{ page_path: string; views: string }>(
      'select page_path, views from public.mkt_ga4_pages order by page_path',
    )
    expect(rows.map((row) => [row.page_path, Number(row.views)])).toEqual([
      ['/', 15],
      ['/contacto', 7],
    ])
  })

  it('una segunda ejecución deja la anterior sin vigencia y solo una current', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const first = await syncDataset(
      context(harness, { fetch: async () => ({ rows: [totalsRow({ sessions: '10' })] }) }),
      DATASETS.ga4_totals,
      DAY,
    )
    const second = await syncDataset(
      context(harness, { fetch: async () => ({ rows: [totalsRow({ sessions: '25' })] }) }),
      DATASETS.ga4_totals,
      DAY,
    )

    expect(second.runId).toBeGreaterThan(first.runId as number)
    const runs = await runsOf(harness)
    expect(runs).toHaveLength(2)
    expect(runs.filter((run) => run.is_current)).toHaveLength(1)
    expect(runs.find((run) => run.is_current)?.id).toBe(second.runId)

    const view = await harness.rows<{ sessions: string }>('select sessions from public.mkt_v_ga4_totals')
    expect(view).toHaveLength(1)
    expect(Number(view[0].sessions)).toBe(25)
  })

  it('--resume omite el dataset ya publicado y no crea otro run', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = { fetch: async () => ({ rows: [totalsRow()] }) }
    await syncDataset(context(harness, fetcher), DATASETS.ga4_totals, DAY)
    const again = await syncDataset(context(harness, fetcher, { resume: true }), DATASETS.ga4_totals, DAY)

    expect(again.status).toBe('skipped')
    expect(await runsOf(harness)).toHaveLength(1)
  })

  it('--dry-run no escribe nada', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = { fetch: async () => ({ rows: [totalsRow()] }) }
    const result = await syncDataset(context(harness, fetcher, { db: null }), DATASETS.ga4_totals, DAY)

    expect(result.status).toBe('dry-run')
    expect(result.runId).toBeNull()
    expect(await runsOf(harness)).toHaveLength(0)
  })
})

describe('syncDataset: huecos y errores del contrato', () => {
  it('REVIEW_EMPTY: un resultado vacío no pisa datos buenos', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    await syncDataset(
      context(harness, { fetch: async () => ({ rows: [pageRow('/', '9')] }) }),
      DATASETS.ga4_pages,
      DAY,
    )
    const empty = await syncDataset(context(harness, { fetch: async () => ({ rows: [] }) }), DATASETS.ga4_pages, DAY)

    expect(empty.status).toBe('review-empty')
    expect(empty.errorCode).toBe('REVIEW_EMPTY')

    const runs = await runsOf(harness, 'ga4_pages')
    expect(runs).toHaveLength(2)
    expect(runs[1].status).toBe('error')
    expect(runs[1].error_code).toBe('REVIEW_EMPTY')
    expect(runs[0].is_current).toBe(true)
    expect(Number(runs[0].row_count)).toBe(1)
  })

  it('un resultado vacío sin datos previos sí publica', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const result = await syncDataset(context(harness, { fetch: async () => ({ rows: [] }) }), DATASETS.ga4_pages, DAY)
    expect(result.status).toBe('success')
    expect(result.rows).toBe(0)
    expect((await runsOf(harness, 'ga4_pages'))[0].status).toBe('success')
  })

  it('STALE_RUN: no publica un run más antiguo que el vigente', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    let newerId = 0
    const fetcher: DatasetFetcher = {
      async fetch() {
        // Un run más nuevo se publica mientras leemos: el nuestro queda obsoleto.
        const newer = await harness.client.insertRun({
          dataset: 'ga4_totals',
          account_id: ACCOUNT,
          day: DAY,
          source_tz: 'Europe/Madrid',
          status: 'running',
        })
        newerId = newer.data!.id
        await harness.client.publish({ p_run: newerId, p_expected: 0, p_limited: false })
        return { rows: [totalsRow()] }
      },
    }

    const result = await syncDataset(context(harness, fetcher), DATASETS.ga4_totals, DAY)
    expect(result.status).toBe('stale')
    expect(result.errorCode).toBe('STALE_RUN')

    const runs = await runsOf(harness)
    expect(runs.filter((run) => run.is_current).map((run) => run.id)).toEqual([newerId])
    expect(runs.find((run) => run.id === result.runId)?.status).toBe('error')
  })

  it('el trigger rechaza escribir en un run ya cerrado', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const result = await syncDataset(
      context(harness, { fetch: async () => ({ rows: [pageRow('/', '4')] }) }),
      DATASETS.ga4_pages,
      DAY,
    )

    const attempt = await harness.client.upsertRows(
      'mkt_ga4_pages',
      [{ run_id: result.runId, page_path: '/otra', views: 1, active_users: 1 }],
      'run_id,page_path',
    )
    expect(attempt.error?.message).toMatch(/RUN_CLOSED/)
  })

  it('fallo a mitad de escritura: cierra como partial con las filas ya escritas', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = {
      fetch: async () => ({ rows: [pageRow('/', '1'), pageRow(`/${'x'.repeat(300)}`, '1')] }),
    }
    const result = await syncDataset(context(harness, fetcher, { batchSize: 1 }), DATASETS.ga4_pages, DAY)

    expect(result.status).toBe('partial')
    expect(result.written).toBe(1)

    const runs = await runsOf(harness, 'ga4_pages')
    expect(runs[0].status).toBe('partial')
    expect(Number(runs[0].row_count)).toBe(1)
    expect(runs[0].is_current).toBe(false)
  })

  it('un fallo parcial conserva la versión anterior vigente y la vista no cambia', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    // 1) Versión buena publicada y vigente.
    const good = await syncDataset(
      context(harness, { fetch: async () => ({ rows: [pageRow('/', '40')] }) }),
      DATASETS.ga4_pages,
      DAY,
    )
    expect(good.status).toBe('success')

    const before = await harness.rows<{ page_path: string; views: string; run_id: number }>(
      'select page_path, views, run_id from public.mkt_v_ga4_pages order by page_path',
    )

    // 2) Relectura que falla a mitad de escritura (segunda fila demasiado larga).
    const broken = await syncDataset(
      context(harness, { fetch: async () => ({ rows: [pageRow('/', '99'), pageRow(`/${'x'.repeat(300)}`, '1')] }) }, { batchSize: 1 }),
      DATASETS.ga4_pages,
      DAY,
    )
    expect(broken.status).toBe('partial')
    expect(broken.written).toBe(1)

    const runs = await runsOf(harness, 'ga4_pages')
    expect(runs).toHaveLength(2)
    // El run parcial no es vigente y el bueno sigue siéndolo.
    expect(runs.find((run) => run.id === broken.runId)?.is_current).toBe(false)
    expect(runs.find((run) => run.id === good.runId)?.is_current).toBe(true)
    expect(runs.filter((run) => run.is_current)).toHaveLength(1)

    // La vista sirve la versión buena: los datos no se han pisado con el parcial.
    const after = await harness.rows<{ page_path: string; views: string; run_id: number }>(
      'select page_path, views, run_id from public.mkt_v_ga4_pages order by page_path',
    )
    expect(after).toEqual(before)
    expect(Number(after[0].views)).toBe(40)
    expect(Number(after[0].run_id)).toBe(Number(good.runId))
  })

  it('un fallo de lectura antes de escribir cierra el run como error', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcher: DatasetFetcher = {
      fetch: async () => {
        throw new Error('la API devolvió un 500')
      },
    }
    const result = await syncDataset(context(harness, fetcher), DATASETS.ga4_totals, DAY)

    expect(result.status).toBe('error')
    const runs = await runsOf(harness)
    expect(runs[0].status).toBe('error')
    expect(runs[0].is_current).toBe(false)
  })

  it('los errores de configuración abortan la ejecución completa', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    await expect(
      syncDataset(
        context(harness, { fetch: async () => ({ rows: [totalsRow()] }) }, { accountIdFor: () => 'ga4_390877072' }),
        DATASETS.ga4_totals,
        DAY,
      ),
    ).rejects.toMatchObject({ code: 'CONFIG_INVALID' })
    expect(await runsOf(harness)).toHaveLength(0)
  })

  it('avisa si los totales no cuadran y falla en modo estricto', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const logger = createMemoryLogger()
    const fetcher: DatasetFetcher = {
      fetch: async () => ({ rows: [pageRow('/', '10')], totals: { metric: 'views', expected: 999 } }),
    }

    const lax = await syncDataset(context(harness, fetcher, { logger }), DATASETS.ga4_pages, DAY)
    expect(lax.status).toBe('success')
    expect(logger.lines.some((line) => line.message.includes('no cuadran'))).toBe(true)

    const strict = await syncDataset(
      context(harness, fetcher, { logger, strictTotals: true }),
      DATASETS.ga4_pages,
      '2026-05-02',
    )
    expect(strict.status).toBe('error')
    expect(strict.errorCode).toBe('TOTALS_MISMATCH')
  })
})

describe('syncDataset: concurrencia', () => {
  it('dos ejecuciones simultáneas dejan una sola versión vigente', async () => {
    const harness = await createHarness()
    afterAll(() => harness.close())

    const fetcherFor = (path: string): DatasetFetcher => ({ fetch: async () => ({ rows: [pageRow(path, '1')] }) })

    const [a, b] = await Promise.all([
      syncDataset(context(harness, fetcherFor('/a')), DATASETS.ga4_pages, DAY),
      syncDataset(context(harness, fetcherFor('/b')), DATASETS.ga4_pages, DAY),
    ])

    expect([a.status, b.status].every((status) => status === 'success' || status === 'stale')).toBe(true)

    const runs = await runsOf(harness, 'ga4_pages')
    expect(runs).toHaveLength(2)
    const current = runs.filter((run) => run.is_current)
    expect(current).toHaveLength(1)

    const view = await harness.rows<{ page_path: string; run_id: number }>(
      'select page_path, run_id from public.mkt_v_ga4_pages',
    )
    expect(view).toHaveLength(1)
    expect(Number(view[0].run_id)).toBe(Number(current[0].id))
  })
})
