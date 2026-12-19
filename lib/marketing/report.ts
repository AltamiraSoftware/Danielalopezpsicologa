/**
 * Informe de conversiones de solo lectura para el dashboard (1.6.15).
 *
 * Junta las fuentes del contrato en un único objeto por rango de fechas:
 *
 * - tráfico (`mkt_v_ga4_totals`): sesiones, usuarios (activos y nuevos),
 *   sesiones con interacción y páginas vistas;
 * - conversiones (`mkt_v_ga4_events`) resueltas con `countConversions`, que es
 *   la única fuente de verdad y evita el doble conteo GA4/GTM;
 * - inversión (`mkt_v_ads_campaigns`): impresiones, clics y coste;
 * - desgloses (`mkt_v_ga4_traffic`, `mkt_v_ga4_landings`, `mkt_v_ga4_events`):
 *   canal, landing, campaña y evento.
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

import { countConversions, countByEvent, type ConversionRow } from './conversions'

export type ReportRange = {
  /** Primer día incluido, `YYYY-MM-DD`. */
  from: string
  /** Último día incluido, `YYYY-MM-DD`. */
  to: string
}

export type TrafficRow = {
  sessions?: number | string | null
  active_users?: number | string | null
  new_users?: number | string | null
  engaged_sessions?: number | string | null
  views?: number | string | null
}

export type ChannelRow = TrafficRow & {
  channel_group?: string | null
}

export type LandingRow = {
  landing_path?: string | null
  sessions?: number | string | null
  engaged_sessions?: number | string | null
}

export type CampaignRow = TrafficRow & {
  campaign_id?: string | null
  campaign_name?: string | null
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
  newUsers: number
  engagedSessions: number
  views: number
}

/** Fila de desglose: siempre con la misma forma, para que la interfaz sea simple. */
export type BreakdownRow = {
  /** Valor de la dimensión (`Organic Search`, `/contacto`, `123`, …). */
  key: string
  /** Nombre legible cuando la dimensión tiene id y nombre (campañas). */
  label: string | null
  sessions: number
  engagedSessions: number
  views: number
}

/** Desglose por evento: qué se hizo, cuántas veces y con qué formulario. */
export type EventBreakdownRow = {
  eventName: string
  /** `(not set)` cuando el envío no se puede atribuir a un formulario. */
  formName: string
  count: number
}

export type ReportInput = {
  range: ReportRange
  traffic: readonly TrafficRow[]
  events: readonly ConversionRow[]
  ads: readonly AdsReportRow[]
  /** Desgloses: opcionales, para no romper llamadas sin esas vistas. */
  channels?: readonly ChannelRow[]
  landings?: readonly LandingRow[]
  campaigns?: readonly CampaignRow[]
}

export type PeriodReport = {
  from: string
  to: string
  traffic: TrafficTotals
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
  }
  rates: {
    /** `engagedSessions / sessions`. */
    engagementRate: number | null
    whatsappRate: number | null
    formRate: number | null
    primaryConversionRate: number | null
    /** `null` sin inversión, sin conversiones reales o con divisas mezcladas. */
    costPerPrimaryConversion: number | null
  }
  breakdowns: {
    channel: BreakdownRow[]
    landing: BreakdownRow[]
    campaign: BreakdownRow[]
    event: EventBreakdownRow[]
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

function keyOf(value: unknown, fallback: string): string {
  const text = value == null ? '' : String(value).trim()
  return text === '' ? fallback : text
}

/**
 * Agrupa filas de sesiones por una dimensión y las ordena por sesiones.
 * Un `Map` acumula, así que dos filas del mismo canal en días distintos suman.
 */
function groupBreakdown<T extends { sessions?: unknown }>(
  rows: readonly T[],
  key: (row: T) => { key: string; label?: string | null },
): BreakdownRow[] {
  const totals = new Map<string, BreakdownRow>()
  for (const row of rows) {
    const identified = key(row)
    const current = totals.get(identified.key) ?? {
      key: identified.key,
      label: identified.label ?? null,
      sessions: 0,
      engagedSessions: 0,
      views: 0,
    }
    current.sessions += nonNegative(row.sessions as number | string | null | undefined)
    const asTraffic = row as TrafficRow
    current.engagedSessions += nonNegative(asTraffic.engaged_sessions)
    current.views += nonNegative(asTraffic.views)
    totals.set(identified.key, current)
  }
  return Array.from(totals.values()).sort(
    (a, b) => b.sessions - a.sessions || a.key.localeCompare(b.key),
  )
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
      newUsers: totals.newUsers + nonNegative(row.new_users),
      engagedSessions: totals.engagedSessions + nonNegative(row.engaged_sessions),
      views: totals.views + nonNegative(row.views),
    }),
    { sessions: 0, activeUsers: 0, newUsers: 0, engagedSessions: 0, views: 0 },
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

  // Desglose por evento: se agrupa por (evento, formulario) para que dos
  // `form_submit` idénticos salvo `form_name` no se fundan en una sola fila.
  const eventBuckets = new Map<string, EventBreakdownRow>()
  for (const row of input.events) {
    const eventName = keyOf(row.event_name, '(not set)')
    const formName = keyOf(row.form_name, '(not set)')
    const id = `${eventName}\u0000${formName}`
    const current = eventBuckets.get(id) ?? { eventName, formName, count: 0 }
    current.count += nonNegative(row.event_count as number | string | null | undefined)
    eventBuckets.set(id, current)
  }

  // `countByEvent` se usa como control: la suma de los desgloses de evento debe
  // coincidir con el recuento por nombre (si no, se avisa en las notas).
  const byEvent = countByEvent(input.events)
  const eventTotals = new Map<string, number>()
  for (const bucket of eventBuckets.values()) {
    eventTotals.set(bucket.eventName, (eventTotals.get(bucket.eventName) ?? 0) + bucket.count)
  }
  for (const [eventName, expected] of byEvent) {
    if ((eventTotals.get(eventName) ?? 0) !== expected) {
      notes.push(`el desglose de \`${eventName}\` no cuadra con su recuento (${expected}).`)
    }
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
    rates: {
      engagementRate: ratio(traffic.engagedSessions, traffic.sessions),
      whatsappRate: ratio(conversions.whatsapp, traffic.sessions),
      formRate: ratio(conversions.formRequests, traffic.sessions),
      primaryConversionRate: ratio(conversions.primary, traffic.sessions),
      costPerPrimaryConversion,
    },
    breakdowns: {
      channel: groupBreakdown(input.channels ?? [], (row) => ({
        key: keyOf(row.channel_group, '(not set)'),
      })),
      landing: groupBreakdown(input.landings ?? [], (row) => ({
        key: keyOf(row.landing_path, '(not set)'),
      })),
      campaign: groupBreakdown(input.campaigns ?? [], (row) => ({
        key: keyOf(row.campaign_id, '-'),
        label: keyOf(row.campaign_name, '') || null,
      })),
      event: Array.from(eventBuckets.values()).sort(
        (a, b) => b.count - a.count || a.eventName.localeCompare(b.eventName),
      ),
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
  channels: 'mkt_v_ga4_traffic',
  landings: 'mkt_v_ga4_landings',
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

/**
 * Informe del periodo leyendo las cinco vistas. Lanza si alguna consulta falla:
 * un desglose vacío por un error de permisos se leería como «sin datos».
 */
export async function readPeriodReport(reader: ReportReader, range: ReportRange): Promise<PeriodReport> {
  const [traffic, events, ads, channels, landings] = await Promise.all([
    reader.selectRange(REPORT_VIEWS.traffic, range),
    reader.selectRange(REPORT_VIEWS.events, range),
    reader.selectRange(REPORT_VIEWS.ads, range),
    reader.selectRange(REPORT_VIEWS.channels, range),
    reader.selectRange(REPORT_VIEWS.landings, range),
  ])
  for (const [name, view, result] of [
    ['tráfico', REPORT_VIEWS.traffic, traffic],
    ['eventos', REPORT_VIEWS.events, events],
    ['Ads', REPORT_VIEWS.ads, ads],
    ['canales', REPORT_VIEWS.channels, channels],
    ['landings', REPORT_VIEWS.landings, landings],
  ] as const) {
    if (result.error) throw new Error(`no se pudo leer ${name} (${view}): ${result.error.message}`)
  }
  const trafficRows = (traffic.data ?? []) as TrafficRow[]
  // La campaña se agrupa con las filas de tráfico (ya traen id y nombre).
  const campaignRows = (channels.data ?? []) as CampaignRow[]
  return buildPeriodReport({
    range,
    traffic: trafficRows,
    events: (events.data ?? []) as ConversionRow[],
    ads: (ads.data ?? []) as AdsReportRow[],
    channels: campaignRows as ChannelRow[],
    landings: (landings.data ?? []) as LandingRow[],
    campaigns: campaignRows,
  })
}
