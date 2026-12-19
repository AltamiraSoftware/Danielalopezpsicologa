// @vitest-environment node
/**
 * Informe de conversiones del periodo (Tarea 1.6.14-C).
 *
 * Comprueba las reglas del informe que alimentará el dashboard 1.6.15:
 * tasas sobre sesiones, coste por conversión solo con inversión y conversiones
 * reales, y clasificación de formularios por `form_name`.
 */

import { describe, expect, it } from 'vitest'

import {
  CONTACT_FORM_ALIAS,
  FREE_CALL_ALIAS,
  FORM_EVENT,
  FORM_NAME_PARAM,
  WHATSAPP_EVENT,
  type ConversionRow,
} from '../../lib/marketing/conversions'
import { buildPeriodReport, readPeriodReport, type ReportRange } from '../../lib/marketing/report'

const RANGE: ReportRange = { from: '2026-11-20', to: '2026-12-17' }

const TRAFFIC = [{ sessions: 64, active_users: 50, views: 88 }, { sessions: 26, active_users: 24, views: 37 }]

const ADS = [{ impressions: 20_000, clicks: 900, cost_micros: 30_000_000, currency: 'EUR' }]

describe('informe · tráfico y conversiones', () => {
  it('suma tráfico de varias filas y calcula las tasas sobre sesiones', () => {
    const report = buildPeriodReport({
      range: RANGE,
      traffic: TRAFFIC,
      events: [
        { event_name: WHATSAPP_EVENT, event_count: 19 },
        { event_name: FORM_EVENT, event_count: 4 },
      ],
      ads: ADS,
    })

    expect(report.traffic).toEqual({
      sessions: 90,
      activeUsers: 74,
      newUsers: 0,
      engagedSessions: 0,
      views: 125,
    })
    expect(report.conversions.primaryConversions).toBe(23)
    expect(report.rates.whatsappRate).toBeCloseTo(0.2111, 4)
    expect(report.rates.formRate).toBeCloseTo(0.0444, 4)
    expect(report.rates.primaryConversionRate).toBeCloseTo(0.2556, 4)
  })

  it('clasifica por form_name cuando GA4 lo expone', () => {
    const events: ConversionRow[] = [
      { event_name: WHATSAPP_EVENT, event_count: 10 },
      { event_name: FORM_EVENT, event_count: 5, [FORM_NAME_PARAM]: CONTACT_FORM_ALIAS },
      { event_name: FORM_EVENT, event_count: 2, [FORM_NAME_PARAM]: FREE_CALL_ALIAS },
      { event_name: FORM_EVENT, event_count: 3 },
    ]
    const report = buildPeriodReport({ range: RANGE, traffic: [{ sessions: 100 }], events, ads: [] })

    expect(report.conversions).toEqual({
      whatsapp: 10,
      contactForm: 5,
      freeCall: 2,
      unattributedForms: 3,
      formRequests: 10,
      primaryConversions: 20,
    })
  })

  it('mantiene el histórico sin form_name como no atribuido, sin reasignarlo', () => {
    const report = buildPeriodReport({
      range: RANGE,
      traffic: [{ sessions: 90 }],
      events: [
        { event_name: WHATSAPP_EVENT, event_count: 19 },
        { event_name: FORM_EVENT, event_count: 4 },
      ],
      ads: [],
    })

    expect(report.conversions.contactForm).toBe(0)
    expect(report.conversions.freeCall).toBe(0)
    expect(report.conversions.unattributedForms).toBe(4)
    // El envío cuenta como solicitud aunque no se sepa de qué formulario.
    expect(report.conversions.primaryConversions).toBe(23)
    expect(report.notes.join(' ')).toContain('unattributedForms')
  })

  it('no cuenta clics del embudo ni eventos de página como conversión', () => {
    const report = buildPeriodReport({
      range: RANGE,
      traffic: [{ sessions: 90 }],
      events: [
        { event_name: 'click_contact_form', event_count: 8 },
        { event_name: 'open_free_call_form', event_count: 7 },
        { event_name: 'free_call_form_submit_attempt', event_count: 1 },
        { event_name: 'page_view', event_count: 125 },
        { event_name: 'click_prices', event_count: 9 },
      ],
      ads: [],
    })

    expect(report.conversions).toMatchObject({
      whatsapp: 0,
      contactForm: 0,
      freeCall: 0,
      unattributedForms: 0,
      formRequests: 0,
      primaryConversions: 0,
    })
  })

  it('con 0 conversiones las tasas son 0 y el coste por conversión no se calcula', () => {
    const report = buildPeriodReport({ range: RANGE, traffic: [{ sessions: 40 }], events: [], ads: ADS })

    expect(report.rates.whatsappRate).toBe(0)
    expect(report.rates.primaryConversionRate).toBe(0)
    expect(report.rates.costPerPrimaryConversion).toBeNull()
    expect(report.notes.join(' ')).toContain('ninguna conversión real')
  })

  it('sin sesiones las tasas son null, no 0', () => {
    const report = buildPeriodReport({ range: RANGE, traffic: [], events: [], ads: [] })
    expect(report.rates.whatsappRate).toBeNull()
    expect(report.rates.formRate).toBeNull()
    expect(report.rates.primaryConversionRate).toBeNull()
  })
})

describe('informe · inversión', () => {
  it('suma micros y calcula coste por conversión principal', () => {
    const report = buildPeriodReport({
      range: RANGE,
      traffic: [{ sessions: 90 }],
      events: [
        { event_name: WHATSAPP_EVENT, event_count: 19 },
        { event_name: FORM_EVENT, event_count: 4 },
      ],
      ads: ADS,
    })

    expect(report.ads.costMicros).toBe(30_000_000)
    expect(report.ads.costEUR).toBe(30)
    expect(report.ads.currency).toBe('EUR')
    // 30 € / 23 conversiones principales
    expect(report.rates.costPerPrimaryConversion).toBeCloseTo(1.3043, 4)
  })

  it('con 0 gasto el coste por conversión es null', () => {
    const report = buildPeriodReport({
      range: RANGE,
      traffic: [{ sessions: 90 }],
      events: [{ event_name: WHATSAPP_EVENT, event_count: 19 }],
      ads: [{ impressions: 100, clicks: 5, cost_micros: 0, currency: 'EUR' }],
    })

    expect(report.ads.costEUR).toBe(0)
    expect(report.rates.costPerPrimaryConversion).toBeNull()
  })

  it('mezclar divisas invalida el coste agregado', () => {
    const report = buildPeriodReport({
      range: RANGE,
      traffic: [{ sessions: 10 }],
      events: [{ event_name: WHATSAPP_EVENT, event_count: 2 }],
      ads: [
        { impressions: 10, clicks: 1, cost_micros: 5_000_000, currency: 'EUR' },
        { impressions: 10, clicks: 1, cost_micros: 4_000_000, currency: 'USD' },
      ],
    })

    expect(report.mixedCurrency).toBe(true)
    expect(report.currency).toBeNull()
    expect(report.rates.costPerPrimaryConversion).toBeNull()
    expect(report.notes.join(' ')).toContain('divisas')
  })
})

describe('informe · lectura de las vistas', () => {
  it('consulta las cinco vistas y falla si una no responde', async () => {
    const calls: Array<{ view: string; from: string; to: string }> = []
    const reader = {
      async selectRange(view: string, range: ReportRange) {
        calls.push({ view, from: range.from, to: range.to })
        if (view === 'mkt_v_ga4_events') return { data: [{ event_name: WHATSAPP_EVENT, event_count: 3 }], error: null }
        if (view === 'mkt_v_ga4_totals') return { data: [{ sessions: 10, active_users: 8, views: 12 }], error: null }
        return { data: [], error: null }
      },
    }

    const report = await readPeriodReport(reader, RANGE)
    expect(calls).toHaveLength(5)
    expect(calls.map((call) => call.view).sort()).toEqual([
      'mkt_v_ads_campaigns',
      'mkt_v_ga4_events',
      'mkt_v_ga4_landings',
      'mkt_v_ga4_totals',
      'mkt_v_ga4_traffic',
    ])
    expect(calls.every((call) => call.from === RANGE.from && call.to === RANGE.to)).toBe(true)
    expect(report.conversions.primaryConversions).toBe(3)

    const broken = {
      async selectRange() {
        return { data: null, error: { message: 'permission denied' } }
      },
    }
    await expect(readPeriodReport(broken, RANGE)).rejects.toThrow(/permission denied/)
  })
})
