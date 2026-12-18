/**
 * Resumen agregado de las filas que se van a escribir (o se acaban de leer en
 * `--dry-run`).
 *
 * Reglas:
 * - Solo se suman las métricas aditivas declaradas en `DATASETS` (`sumMetrics`).
 * - Si el dataset declara `summaryDimension` (p. ej. `ga4_events` → `event_name`)
 *   se añade el desglose por esa dimensión, que es lo que permite comprobar que
 *   diez clics siguen siendo diez y ver la distribución de eventos por nombre.
 * - Nunca se imprimen dimensiones con datos personales: las dimensiones del
 *   contrato son rutas, campañas, canales y nombres de evento.
 */

import { DATASETS, type DatasetName } from './datasets'
import { addMetric, displayMetric, NOT_SET } from './normalize'

/** Nº máximo de grupos que se listan en el desglose. */
export const SUMMARY_GROUP_LIMIT = 25

export type SummaryGroup = {
  /** Valor de la dimensión del desglose (p. ej. el nombre del evento). */
  value: string
  /** Métricas del grupo, con el nombre canónico de la columna. */
  metrics: Record<string, string>
  /** Filas que cayeron en el grupo. */
  rows: number
}

export type DatasetSummary = {
  dataset: DatasetName
  rows: number
  /** Total de cada métrica aditiva, sin decimales de relleno. */
  totals: Record<string, string>
  /** Métrica que se destaca como cabecera (eventos, clics, sesiones…). */
  primaryMetric: string | null
  breakdownDimension: string | null
  breakdown: SummaryGroup[]
  /** Grupos no listados por exceder `SUMMARY_GROUP_LIMIT`. */
  omittedGroups: number
}

const PRIMARY_METRIC_PREFERENCE = ['event_count', 'sessions', 'impressions', 'views', 'conversions']

function textOf(value: unknown): string {
  if (value == null) return NOT_SET
  const text = String(value).trim()
  return text.length === 0 ? NOT_SET : text
}

export function summarizeDataset(
  dataset: DatasetName,
  rows: readonly Record<string, unknown>[],
  limit: number = SUMMARY_GROUP_LIMIT,
): DatasetSummary {
  const spec = DATASETS[dataset]
  const metrics = spec.sumMetrics
  const totals: Record<string, string> = {}
  for (const metric of metrics) totals[metric] = '0'

  const dimension = spec.summaryDimension ?? null
  const groups = new Map<string, SummaryGroup>()
  for (const row of rows) {
    for (const metric of metrics) {
      totals[metric] = addMetric(totals[metric] as string, textOf(row[metric] ?? '0'))
    }
    if (!dimension) continue
    const value = textOf(row[dimension])
    const group = groups.get(value) ?? {
      value,
      metrics: Object.fromEntries(metrics.map((metric) => [metric, '0'])),
      rows: 0,
    }
    for (const metric of metrics) {
      group.metrics[metric] = addMetric(group.metrics[metric] as string, textOf(row[metric] ?? '0'))
    }
    group.rows += 1
    groups.set(value, group)
  }

  const ordered = Array.from(groups.values()).sort((a, b) => {
    const left = metrics.length > 0 ? b.metrics[metrics[0] as string] : '0'
    const right = metrics.length > 0 ? a.metrics[metrics[0] as string] : '0'
    return compareMetric(left as string, right as string) || a.value.localeCompare(b.value)
  })

  const primaryMetric = metrics.find((metric) => PRIMARY_METRIC_PREFERENCE.includes(metric)) ?? metrics[0] ?? null

  return {
    dataset,
    rows: rows.length,
    totals: Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, displayMetric(value)])),
    primaryMetric,
    breakdownDimension: dimension,
    breakdown: ordered.slice(0, limit).map((group) => ({
      value: group.value,
      rows: group.rows,
      metrics: Object.fromEntries(Object.entries(group.metrics).map(([key, value]) => [key, displayMetric(value)])),
    })),
    omittedGroups: Math.max(0, ordered.length - limit),
  }
}

/** Compara dos métricas en formato cadena sin pasar por coma flotante. */
function compareMetric(a: string, b: string): number {
  const left = BigInt(a.split('.')[0] ?? '0')
  const right = BigInt(b.split('.')[0] ?? '0')
  return left === right ? 0 : left > right ? 1 : -1
}

/** Líneas de texto del resumen, listas para imprimir por consola. */
export function formatDatasetSummary(summary: DatasetSummary): string[] {
  const lines: string[] = []
  const totals = Object.entries(summary.totals)
    .map(([metric, value]) => `${metric}=${value}`)
    .join('  ')
  lines.push(`  ${summary.dataset}: ${summary.rows} filas  ${totals}`)

  if (summary.breakdownDimension && summary.breakdown.length > 0) {
    const metrics = Object.keys(summary.breakdown[0]?.metrics ?? {})
    lines.push(`    por ${summary.breakdownDimension}:`)
    for (const group of summary.breakdown) {
      const values = metrics.map((metric) => `${metric}=${group.metrics[metric]}`).join('  ')
      lines.push(`      ${group.value} (${group.rows})  ${values}`)
    }
    if (summary.omittedGroups > 0) {
      lines.push(`      … ${summary.omittedGroups} grupos más`)
    }
  }
  return lines
}
