/**
 * Informe de conversiones de solo lectura para el dashboard (1.6.15).
 *
 * Junta las tres fuentes del contrato en un único objeto por rango de fechas:
 *
 * - tráfico (`mkt_v_ga4_totals`): sesiones, usuarios activos y páginas vistas;
 * - conversiones (`mkt_v_ga4_events`) resueltas con `countConversions`, que es
 *   la única fuente de verdad y evita el doble conteo GA4/GTM;
 * - inversión (`mkt_v_ads_campaigns`): impresiones, clics y coste.
 *
 * Reglas:
 * - Las **conversiones de Google Ads no se usan**: el seguimiento de Ads mezcla
 *   conversiones históricas contaminadas (formularios de etapas anteriores), así
 *   que el coste por conversión se calcula con las conversiones de GA4.
 * - `costPerPrimaryConversion` solo existe si hay inversión **y** conversiones
 *   reales; en cualquier otro caso es `null`, nunca 0 (un 0 se lee como «gratis»).
 * - Los envíos sin `form_name` quedan en `unattributedForms` y **no** se
 *   reasignan al formulario de contacto: el histórico no se puede repartir.
 * - Las tasas son fracciones (0,021 = 2,1 %) sobre sesiones; `null` sin sesiones.
 *
 * Es solo lectura: no escribe ni publica nada y no construye interfaz.
 */

import { countConversions, type ConversionRow } from './conversions'

export type ReportRange = {
  /** Primer día incluido, `YYYY-MM-DD`. */
  from: string
  /** Último día incluido, `YYYY-MM-DD`. */
  to: string
}

export type TrafficRow = {
  sessions?: number | string | null
  active_users?: number | string | null
  views?: number | string | null
}

export type AdsReportRow = {
  impressions?: number | string | null
  clicks?: number | string | null
  cost_micros?: number | string | null
  currency?: string | null
}

export type TrafficTotals = {
  sessions: number
  activeUsers: number
  views: number
}

export type ReportInput = {
  range: ReportRange
  traffic: readonly TrafficRow[]
  events: readonly ConversionRow[]
  ads: readonly AdsReportRow[]
}

export type PeriodReport = {
  from: string
  to: string
  traffic: {
    sessions: number
    activeUsers: number
    views: number
  }
  conversions: {
    whatsapp: number
    contactForm: number
    freeCall: number
    unattributedForms: number
    /** `contactForm + freeCall + unattributedForms`; cada envío, una vez. */
    formRequests: number
    /** `whatsapp + formRequests`: el objetivo «solicitudes de sesión». */
    primaryConversions: number
  }
  ads: {
    impressions: number
    clicks: number
    costMicros: number
    /** Coste en la divisa de la cuenta, ya dividido por 1e6. */
    costEUR: number
    currency: string | null
    /** `true` si el rango mezcla divisas: el coste agregado no es comparable. */
  }
  derived: {
    whatsappRate: number | null
    formRate: number | null
    primaryConversionRate: number | null
    costPerPrimaryConversion: number | null
  }
  currency: string | null
  mixedCurrency: boolean
  notes: string[]
}

function toNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function nonNegative(value: number | string | null | undefined): number {
  return Math.max(0, toNumber(value))
}

/** Redondeo a 4 decimales sin arrastrar el ruido de la coma flotante. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function ratio(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null
  return round4(numerator / denominator)
}

/** Coste en divisa a partir de micros, con 2 decimales (céntimos). */
function microsToCurrency(value: number): number {
  return Math.round(value) / 1_000_000
}

/**
 * Construye el informe del periodo. Función pura: los tests le pasan filas
 * sintéticas con la forma de las vistas del contrato.
 */
export function buildPeriodReport(input: ReportInput): PeriodReport {
  const traffic = input.traffic.reduce<TrafficTotals>(
    (totals, row) => ({
      sessions: totals.sessions + nonNegative(row.sessions),
      activeUsers: totals.activeUsers + nonNegative(row.active_users),
      views: totals.views + nonNegative(row.views),
    }),
    { sessions: 0, activeUsers: 0, views: 0 },
  )

  const conversions = countConversions(input.events)

  let costMicros = 0
  let impressions = 0
  let clicks = 0
  const currencies = new Set<string>()
  for (const row of input.ads) {
    impressions += nonNegative(row.impressions)
    clicks += nonNegative(row.clicks)
    costMicros += nonNegative(row.cost_micros)
    const currency = row.currency == null ? '' : String(row.currency).trim()
    if (currency !== '') currencies.add(currency.toUpperCase())
  }
  const mixedCurrency = currencies.size > 1
  const currency = currencies.size === 1 ? Array.from(currencies)[0] ?? null : null

  const cost = Math.round(costMicros) / 1_000_000
  const notes = [...conversions.notes]
  if (mixedCurrency) {
    notes.push(
      `el rango mezcla divisas (${Array.from(currencies).sort().join(', ')}): ` +
        'el coste agregado no es comparable y no se calcula coste por conversión.',
    )
  }
  if (conversions.unattributedForms > 0 && !notes.some((note) => note.includes('unattributedForms'))) {
    notes.push(
      `${conversions.unattributedForms} envío(s) sin \`form_name\` se mantienen en ` +
        '`unattributedForms`: el histórico no se reasigna al formulario de contacto.',
    )
  }

  // El coste por conversión exige inversión y conversiones reales. Con 0 en
  // cualquiera de los dos lados devuelve `null`: un 0 se leería como «gratis».
  const costPerPrimaryConversion =
    cost > 0 && conversions.primary > 0 && !mixedCurrency ? round4(cost / conversions.primary) : null
  if (cost > 0 && conversions.primary === 0) {
    notes.push('hay inversión pero ninguna conversión real en el periodo: no se calcula coste por conversión.')
  }

  return {
    from: input.range.from,
    to: input.range.to,
    traffic,
    conversions: {
      whatsapp: conversions.whatsapp,
      contactForm: conversions.contactForm,
      freeCall: conversions.freeCall,
      unattributedForms: conversions.unattributedForms,
      formRequests: conversions.formRequests,
      primaryConversions: conversions.primary,
    },
    ads: {
      impressions,
      clicks,
      costMicros: Math.round(costMicros),
      costEUR: microsToCurrency(costMicros),
      currency,
    },
    derived: {
      whatsappRate: ratio(conversions.whatsapp, traffic.sessions),
      formRate: ratio(conversions.formRequests, traffic.sessions),
      primaryConversionRate: ratio(conversions.primary, traffic.sessions),
      costPerPrimaryConversion,
    },
    currency,
    mixedCurrency,
    notes,
  }
}

/** Vistas del contrato que necesita el informe. */
export const REPORT_VIEWS = {
  traffic: 'mkt_v_ga4_totals',
  events: 'mkt_v_ga4_events',
  ads: 'mkt_v_ads_campaigns',
} as const

type ViewResult = { data: unknown[] | null; error: { message: string } | null }

/** Costura mínima con Supabase: solo `select` sobre una vista y un rango de días. */
export type ReportReader = {
  selectRange: (view: string, range: ReportRange) => Promise<ViewResult>
}

/**
 * Lector de solo lectura sobre el cliente de Supabase. No filtra por
 * `is_current`/`status`: las vistas `mkt_v_*` ya lo hacen, y filtrar dos veces
 * escondería un cambio de contrato.
 */
export function createSupabaseReportReader(client: {
  from: (view: string) => {
    select: (columns: string) => {
      gte: (column: string, value: string) => {
        lte: (column: string, value: string) => PromiseLike<ViewResult>
      }
    }
  }
}): ReportReader {
  return {
    async selectRange(view, range) {
      const { data, error } = await client.from(view).select('*').gte('day', range.from).lte('day', range.to)
      return { data: (data as unknown[] | null) ?? null, error: error ?? null }
    },
  }
}

/** Informe del periodo leyendo las tres vistas. Lanza si alguna consulta falla. */
export async function readPeriodReport(reader: ReportReader, range: ReportRange): Promise<PeriodReport> {
  const [traffic, events, ads] = await Promise.all([
    reader.selectRange(REPORT_VIEWS.traffic, range),
    reader.selectRange(REPORT_VIEWS.events, range),
    reader.selectRange(REPORT_VIEWS.ads, range),
  ])
  for (const [name, result] of [
    ['tráfico', traffic],
    ['eventos', events],
    ['Ads', ads],
  ] as const) {
    if (result.error) throw new Error(`no se pudo leer ${name} (${REPORT_VIEWS.traffic}): ${result.error.message}`)
  }
  return buildPeriodReport({
    range,
    traffic: (traffic.data ?? []) as TrafficRow[],
    events: (events.data ?? []) as ConversionRow[],
    ads: (ads.data ?? []) as AdsReportRow[],
  })
}
