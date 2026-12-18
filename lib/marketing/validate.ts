/**
 * Validación previa a la escritura: forma de las filas y coherencia de totales.
 *
 * Se ejecuta siempre antes del `upsert` (y también en `--dry-run`), de modo que
 * un cambio de esquema en la API de Google se detecta en el proceso, no al
 * chocar con un `check` de Postgres.
 */

import type { DatasetDescriptor } from './datasets'
import { MarketingError } from './errors'
import { addNumeric8, numeric8 } from './normalize'

const NUMERIC_COLUMNS = /^(key_events|conversions|all_conversions|conversion_value|all_conversion_value)$/

/** Comprueba que cada fila tiene la clave primaria completa y métricas numéricas. */
export function assertRowShape(
  rows: readonly Record<string, unknown>[],
  descriptor: DatasetDescriptor,
): void {
  // `run_id` lo añade el escritor: no forma parte de lo que devuelve la API.
  const keyColumns = descriptor.primaryKey.filter((column) => column !== 'run_id')
  const columns = new Set([...keyColumns, ...descriptor.sumMetrics])

  rows.forEach((row, index) => {
    for (const column of keyColumns) {
      const value = row[column]
      if (typeof value !== 'string' || value.length === 0) {
        throw new MarketingError('SCHEMA_MISMATCH', `${descriptor.dataset}: falta la dimensión ${column}`, {
          details: { dataset: descriptor.dataset, column, row: index },
        })
      }
    }
    for (const column of descriptor.sumMetrics) {
      const value = row[column]
      if (value == null) {
        throw new MarketingError('SCHEMA_MISMATCH', `${descriptor.dataset}: falta la métrica ${column}`, {
          details: { dataset: descriptor.dataset, column, row: index },
        })
      }
      const text = String(value)
      if (NUMERIC_COLUMNS.test(column)) {
        if (!/^-?\d+(\.\d+)?$/.test(text)) {
          throw new MarketingError('SCHEMA_MISMATCH', `${descriptor.dataset}: ${column} no es numérico`, {
            details: { dataset: descriptor.dataset, column, row: index },
          })
        }
      } else if (!/^\d+$/.test(text)) {
        throw new MarketingError('SCHEMA_MISMATCH', `${descriptor.dataset}: ${column} no es un entero`, {
          details: { dataset: descriptor.dataset, column, row: index },
        })
      }
    }
    for (const column of Object.keys(row)) {
      if (!columns.has(column) && column !== 'run_id' && row[column] == null) {
        throw new MarketingError('SCHEMA_MISMATCH', `${descriptor.dataset}: columna ${column} vacía`, {
          details: { dataset: descriptor.dataset, column, row: index },
        })
      }
    }
  })
}

/** Suma una métrica decimal sobre un conjunto de filas (sin coma flotante). */
export function sumMetric(rows: readonly Record<string, unknown>[], metric: string): string {
  return rows.reduce((total, row) => addNumeric8(total, numeric8(row[metric])), numeric8('0'))
}

export type TotalsCheck = {
  metric: string
  expected: string
  actual: string
  delta: number
  ok: boolean
}

/**
 * Compara el total de una métrica con el valor de control que publica la API
 * (por ejemplo, las conversiones de `keyEvents` en el informe de totales).
 * `tolerance` es la diferencia relativa admitida (por defecto 1 %).
 */
export function validateTotals(input: {
  rows: readonly Record<string, unknown>[]
  metric: string
  expected: number | string
  tolerance?: number
}): TotalsCheck {
  const expected = numeric8(input.expected)
  const actual = sumMetric(input.rows, input.metric)
  const expectedNumber = Number(expected)
  const actualNumber = Number(actual)
  const delta = actualNumber - expectedNumber
  const relative = expectedNumber === 0 ? (actualNumber === 0 ? 0 : 1) : Math.abs(delta) / Math.abs(expectedNumber)
  return {
    metric: input.metric,
    expected,
    actual,
    delta,
    ok: relative <= (input.tolerance ?? 0.01),
  }
}
