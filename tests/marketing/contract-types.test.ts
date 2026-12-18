// @vitest-environment node
/**
 * Coherencia entre el registro de datasets (`lib/marketing/datasets.ts`) y el
 * contrato SQL: la clave primaria de cada descriptor debe ser exactamente la que
 * declara `docs/Daniela_v2.sql`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { DATASETS, DATASET_NAMES, datasetsForSource } from '../../lib/marketing/datasets'

const SQL = readFileSync(join(process.cwd(), 'docs', 'Daniela_v2.sql'), 'utf8')

/** `create table if not exists public.mkt_x ( ... primary key(a,b) )` → PK por tabla. */
function primaryKeysFromSql(): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  const tablePattern = /create table if not exists public\.(mkt_[a-z0-9_]+)\s*\(([\s\S]*?)\n\);/gi
  for (const match of Array.from(SQL.matchAll(tablePattern))) {
    const table = match[1]
    const body = match[2]
    if (!table || !body) continue
    const pk = /primary key\s*\(([^)]*)\)/i.exec(body)
    if (!pk || !pk[1]) continue
    result[table] = pk[1]
      .split(',')
      .map((column) => column.trim())
      .filter(Boolean)
  }
  return result
}

const SQL_PKS = primaryKeysFromSql()

describe('claves primarias del registro de datasets', () => {
  it('el contrato declara una PK para cada tabla de datos mkt_*', () => {
    for (const descriptor of Object.values(DATASETS)) {
      if (descriptor.table === 'mkt_runs') continue
      expect(SQL_PKS[descriptor.table], `falta la PK de ${descriptor.table}`).toBeDefined()
    }
  })

  it('cada descriptor copia la PK del contrato en el mismo orden', () => {
    for (const name of DATASET_NAMES) {
      const descriptor = DATASETS[name]
      expect(descriptor.primaryKey, `PK distinta en ${name}`).toEqual(SQL_PKS[descriptor.table])
      expect(descriptor.primaryKey[0]).toBe('run_id')
    }
  })

  it('las métricas que se suman existen como columnas de la tabla', () => {
    for (const descriptor of Object.values(DATASETS)) {
      const body = new RegExp(`create table if not exists public\\.${descriptor.table}\\s*\\(([\\s\\S]*?)\\n\\);`, 'i').exec(
        SQL,
      )
      expect(body, `no se encontró ${descriptor.table}`).not.toBeNull()
      for (const column of descriptor.sumMetrics) {
        expect(body?.[1], `${descriptor.table}.${column}`).toMatch(new RegExp(`\\b${column}\\b`))
      }
    }
  })

  it('la columna generada `dataset` no se declara como métrica', () => {
    for (const descriptor of Object.values(DATASETS)) {
      expect(descriptor.sumMetrics).not.toContain('dataset')
      expect(descriptor.primaryKey).not.toContain('dataset')
    }
  })

  it('separa los datasets por origen', () => {
    expect(datasetsForSource('ga4').map((descriptor) => descriptor.dataset)).toEqual([
      'ga4_totals',
      'ga4_traffic',
      'ga4_landings',
      'ga4_pages',
      'ga4_events',
    ])
    expect(datasetsForSource('google_ads').map((descriptor) => descriptor.dataset)).toEqual([
      'ads_campaigns',
      'ads_groups',
      'ads_keywords',
      'ads_terms',
      'ads_actions',
    ])
    expect(DATASETS.ads_actions.sumMetrics).not.toContain('cost_micros')
    expect(DATASETS.ads_actions.sumMetrics).not.toContain('clicks')
    expect(DATASET_NAMES).toHaveLength(10)
  })
})
