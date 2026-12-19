// @vitest-environment node
/**
 * Simulación de la conciliación GA4 ↔ Supabase (Tarea 1.6.14-B, punto 6).
 *
 * Se aplica el contrato real en Postgres aislado (PGlite), se importan las filas
 * que devolvería la API de GA4 para el 20-nov…17-dic y se comparan los dos
 * lados:
 *
 *   GA4 (respuesta simulada)            Supabase (mkt_v_ga4_events)
 *   click_whatsapp = 19                 → 19
 *   click_contact_form = 8              → 8 (clic, NO conversión)
 *   form_submit = 4                     → 4 (envíos correctos)
 *
 * Antes del arreglo, `form_submit` no estaba en `ALLOWED_EVENTS`, así que la
 * tabla de Supabase solo tenía 0 filas de formulario y la conciliación no
 * cuadraba nunca. Este test es la prueba de que ahora cuadra y de que
 * reprocesar no duplica.
 */

import { describe, expect, it } from 'vitest'

import { parseBackfillArgs, runBackfill } from '../../lib/marketing/backfill'
import { countConversions } from '../../lib/marketing/conversions'
import type { MarketingEnv } from '../../lib/marketing/env'
import { createMemoryLogger } from '../../lib/marketing/logger'
import type { Runtime } from '../../lib/marketing/runtime'
import type { DatasetFetcher } from '../../lib/marketing/sync'
import { createHarness } from './helpers/pglite'

/** Fila de eventos con la forma que escribe el importador tras la v2.2. */
function importedEventRow(eventName: string, formName: string, count = 1) {
  return {
    event_name: eventName,
    page_path: '/contacto',
    source: 'google',
    medium: 'organic',
    campaign_id: '(not set)',
    campaign_name: '(not set)',
    event_channel: '(not set)',
    event_location: '(not set)',
    page_context: '(not set)',
    form_name: formName,
    event_count: count,
    total_users: count,
    key_events: '0.00000000',
  }
}

const DAY = '2026-12-16'
const NOW = new Date('2026-12-18T09:00:00Z')

/** Filas tal y como las mapea `createGa4Fetcher` a partir de la API de GA4. */
const EVENT_ROWS = [
  { event_name: 'click_whatsapp', event_count: 19 },
  { event_name: 'click_contact_form', event_count: 8 },
  { event_name: 'form_submit', event_count: 4 },
].map((row) => ({
  event_name: row.event_name,
  page_path: '/contacto',
  source: 'google',
  medium: 'organic',
  campaign_id: '(not set)',
  campaign_name: '(not set)',
  event_channel: '(not set)',
  event_location: '(not set)',
  page_context: '(not set)',
  // v2.2: el plan de GA4 siempre escribe la columna (aunque GA4 no la exponga).
  form_name: '(not set)',
  event_count: row.event_count,
  total_users: row.event_count,
  key_events: '0.00000000',
}))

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

const fetcher: DatasetFetcher = {
  async preflight(descriptor) {
    return descriptor.requiresCurrency ? { currency: 'EUR' } : {}
  },
  async fetch(descriptor) {
    return { rows: descriptor.dataset === 'ga4_events' ? EVENT_ROWS : [] }
  },
}

function runtimeFor(db: Runtime['db'], fetcherImpl: DatasetFetcher = fetcher): Runtime {
  return {
    env: envFor(),
    db,
    logger: createMemoryLogger(),
    timeZone: 'Europe/Madrid',
    dryRun: false,
    fetcherFor: () => fetcherImpl,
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
}

const args = parseBackfillArgs(
  ['--source=ga4', `--from=${DAY}`, `--to=${DAY}`, '--dataset=ga4_events'],
  NOW,
)

describe('conciliación GA4 ↔ Supabase (simulación)', () => {
  it('los envíos de formulario llegan a Supabase y cuadran con GA4', async () => {
    const harness = await createHarness()
    const summary = await runBackfill({ runtime: runtimeFor(harness.client), args, now: NOW })

    const rows = await harness.rows<{ event_name: string; event_count: number }>(
      'select event_name, event_count from public.mkt_v_ga4_events order by event_name',
    )
    await harness.close()

    expect(summary.ok).toBe(true)
    expect(rows.map((row) => row.event_name)).toEqual(['click_contact_form', 'click_whatsapp', 'form_submit'])

    const ga4 = countConversions(EVENT_ROWS)
    const supabase = countConversions(rows)

    // GA4 ↔ Supabase: mismos números en los dos lados.
    expect(supabase).toMatchObject({
      whatsapp: ga4.whatsapp,
      contactForm: ga4.contactForm,
      freeCall: ga4.freeCall,
      formRequests: ga4.formRequests,
      primary: ga4.primary,
    })
    expect(supabase).toMatchObject({ whatsapp: 19, formRequests: 4, primary: 23 })
    // El clic en el CTA (8) nunca se coló en el total de conversiones, y los
    // envíos sin `form_name` quedan como no atribuidos.
    expect(supabase.contactForm).toBe(0)
    expect(supabase.unattributedForms).toBe(4)
  })

  it('reprocesar el mismo día no duplica la conversión', async () => {
    const harness = await createHarness()
    await runBackfill({ runtime: runtimeFor(harness.client), args, now: NOW })
    // Segunda pasada: mismo día, mismo run idempotente por (dataset, cuenta, día).
    await runBackfill({ runtime: runtimeFor(harness.client), args, now: NOW })

    const rows = await harness.rows<{ event_name: string; event_count: number }>(
      'select event_name, event_count from public.mkt_v_ga4_events',
    )
    const current = await harness.rows<{ n: number }>(
      'select count(*)::int as n from public.mkt_runs where is_current and dataset = $1',
      ['ga4_events'],
    )
    await harness.close()

    expect(countConversions(rows).primary).toBe(23)
    // Una sola versión vigente por día: la vista no acumula importaciones.
    expect(Number(current[0].n)).toBe(1)
  })
})

/**
 * v2.2: dos `form_submit` idénticos salvo `form_name`. Antes de la migración
 * chocaban en la clave primaria y una de las dos conversiones se perdía.
 */
describe('conciliación GA4 ↔ Supabase con form_name (v2.2)', () => {
  const formRows = [
    importedEventRow('form_submit', 'lead_form_success', 2),
    importedEventRow('form_submit', 'free_call_form_success', 1),
  ]
  const splitFetcher: DatasetFetcher = {
    async preflight(descriptor) {
      return descriptor.requiresCurrency ? { currency: 'EUR' } : {}
    },
    async fetch(descriptor) {
      return { rows: descriptor.dataset === 'ga4_events' ? formRows : [] }
    },
  }

  it('guarda las dos filas y las clasifica por formulario', async () => {
    const harness = await createHarness()
    const summary = await runBackfill({ runtime: runtimeFor(harness.client, splitFetcher), args, now: NOW })

    const rows = await harness.rows<{ event_name: string; event_count: number; form_name: string }>(
      'select event_name, event_count, form_name from public.mkt_v_ga4_events order by form_name',
    )
    await harness.close()

    expect(summary.ok).toBe(true)
    // Dos filas distintas, no una sobrescrita ni dos duplicadas.
    expect(rows).toEqual([
      { event_name: 'form_submit', event_count: 1, form_name: 'free_call_form_success' },
      { event_name: 'form_submit', event_count: 2, form_name: 'lead_form_success' },
    ])

    const conversions = countConversions(rows)
    expect(conversions).toMatchObject({
      contactForm: 2,
      freeCall: 1,
      unattributedForms: 0,
      formRequests: 3,
      primary: 3,
    })
  })

  it('un período sin form_name en GA4 se guarda como (not set), nunca como NULL', async () => {
    const harness = await createHarness()
    await runBackfill({ runtime: runtimeFor(harness.client), args, now: NOW })
    const stored = await harness.rows<{ form_name: string; n: number }>(
      `select form_name, count(*)::int as n from public.mkt_v_ga4_events
        where event_name = 'form_submit' group by form_name`,
    )
    const nulls = await harness.rows<{ n: number }>(
      'select count(*)::int as n from public.mkt_ga4_events where form_name is null',
    )
    await harness.close()

    expect(stored).toEqual([{ form_name: '(not set)', n: 1 }])
    expect(Number(nulls[0].n)).toBe(0)
  })
})
