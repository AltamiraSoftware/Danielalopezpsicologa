// @vitest-environment node
/**
 * Resumen agregado (`--summary`): totales por dataset y desglose por la
 * dimensión declarada. Comprueba que diez clics reales siguen siendo diez tanto
 * en `ga4_events` como en `ads_campaigns`, y que `cost_micros` conserva el
 * entero original.
 */

import { describe, expect, it } from 'vitest'

import { DATASETS } from '../../lib/marketing/datasets'
import { formatDatasetSummary, summarizeDataset } from '../../lib/marketing/summary'

const eventRow = (over: Record<string, unknown> = {}) => ({
  event_name: 'click_whatsapp',
  page_path: '/contacto',
  source: 'google',
  medium: 'cpc',
  campaign_id: '123',
  campaign_name: 'campana',
  event_channel: 'organic',
  event_location: 'home_cta',
  page_context: 'hero',
  event_count: 1,
  total_users: 1,
  key_events: '0.00000000',
  ...over,
})

describe('summarizeDataset', () => {
  it('diez clics reales son diez, con o sin desglose de contexto', () => {
    const rows = Array.from({ length: 10 }, () => eventRow())
    const summary = summarizeDataset('ga4_events', rows)

    expect(summary.rows).toBe(10)
    expect(summary.totals.event_count).toBe('10')
    expect(summary.breakdownDimension).toBe('event_name')
    expect(summary.breakdown).toHaveLength(1)
    expect(summary.breakdown[0].value).toBe('click_whatsapp')
    expect(summary.breakdown[0].metrics.event_count).toBe('10')
    expect(summary.breakdown[0].rows).toBe(10)

    // El desglose de contexto no altera el total: solo cambia las dimensiones.
    const withContext = summarizeDataset(
      'ga4_events',
      rows.map((row, index) => ({ ...row, page_context: index < 4 ? 'hero' : 'footer' })),
    )
    expect(withContext.totals.event_count).toBe('10')
    expect(withContext.breakdown).toHaveLength(1)
  })

  it('agrupa por nombre de evento y ordena de mayor a menor', () => {
    const rows = [
      ...Array.from({ length: 2 }, () => eventRow({ event_name: 'click_doctoralia' })),
      ...Array.from({ length: 5 }, () => eventRow({ event_name: 'click_whatsapp' })),
      eventRow({ event_name: 'lead_form_success', key_events: '1.00000000' }),
    ]
    const summary = summarizeDataset('ga4_events', rows)

    expect(summary.totals.event_count).toBe('8')
    expect(summary.breakdown.map((group) => `${group.value}:${group.metrics.event_count}`)).toEqual([
      'click_whatsapp:5',
      'click_doctoralia:2',
      'lead_form_success:1',
    ])
    expect(summary.totals.key_events).toBe('1')
  })

  it('conserva el entero de `cost_micros` sin pasar por coma flotante', () => {
    const rows = [
      { campaign_id: '1', impressions: '9007199254740993', clicks: '1', cost_micros: '9007199254740993' },
      { campaign_id: '1', impressions: '9007199254740993', clicks: '1', cost_micros: '9007199254740993' },
    ]
    const summary = summarizeDataset('ads_campaigns', rows)

    // 2 × (2^53 + 1): en coma flotante daría 18014398509481984.
    expect(summary.totals.cost_micros).toBe('18014398509481986')
    expect(summary.totals.clicks).toBe('2')
    expect(summary.breakdownDimension).toBeNull()
    expect(summary.breakdown).toEqual([])
  })

  it('limita el número de grupos listados e informa de los omitidos', () => {
    const rows = Array.from({ length: 40 }, (_, index) => eventRow({ event_name: `evento_${index}` }))
    const summary = summarizeDataset('ga4_events', rows, 5)

    expect(summary.rows).toBe(40)
    expect(summary.totals.event_count).toBe('40')
    expect(summary.breakdown).toHaveLength(5)
    expect(summary.omittedGroups).toBe(35)
  })
})

describe('formatDatasetSummary', () => {
  it('imprime totales y desglose en texto plano', () => {
    const rows = Array.from({ length: 10 }, () => eventRow())
    const lines = formatDatasetSummary(summarizeDataset('ga4_events', rows))
    const text = lines.join('\n')

    expect(lines[0]).toContain('ga4_events: 10 filas')
    expect(lines[0]).toContain('event_count=10')
    expect(text).toContain('por event_name')
    expect(text).toContain('click_whatsapp (10)')
    // Nunca se imprimen valores personales: solo nombres de evento y rutas.
    expect(text).not.toContain('@')
  })

  it('sin dimensión de desglose solo muestra los totales', () => {
    const summary = summarizeDataset('ads_campaigns', [
      { campaign_id: '1', impressions: '10', clicks: '2', cost_micros: '5000000' },
    ])
    const lines = formatDatasetSummary(summary)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('ads_campaigns: 1 filas')
    expect(lines[0]).toContain('cost_micros=5000000')
  })

  it('el registro de datasets declara la dimensión de resumen solo donde aporta', () => {
    expect(DATASETS.ga4_events.summaryDimension).toBe('event_name')
    expect(DATASETS.ads_campaigns.summaryDimension).toBeUndefined()
  })
})
