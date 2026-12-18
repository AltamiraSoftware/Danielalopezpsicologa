// @vitest-environment node
/**
 * Configuración de Vercel Schedules en `vercel.json`.
 *
 * La sincronización diaria dejó de ser un Cron Job (target `path` + secreto) y
 * pasó a ser un **Schedule sobre una función privada**: el disparador
 * `schedule/v1beta` hace que la función no tenga URL pública y solo la pueda
 * invocar el programador de Vercel. Estas comprobaciones evitan que una edición
 * descuidada vuelva a exponer el endpoint o rompa el identificador de build.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
  crons?: unknown[]
  functions?: Record<string, { experimentalTriggers?: Array<{ type?: string }> }>
  schedules?: Record<string, { schedule?: string; timezone?: string; function?: string; path?: string }>
}

// Ruta de origen de la función y su identificador en el build output
// (`.vercel/output/functions/api/cron/marketing-sync.func` → sin el `.func`).
const SOURCE = 'app/api/cron/marketing-sync/route.ts'
const IDENTIFIER = 'api/cron/marketing-sync'
const NAME = 'marketing-sync'

describe('vercel.json · Vercel Schedules', () => {
  it('ya no declara Cron Jobs (`crons`)', () => {
    // Si se mantiene `crons` además de `schedules`, la ruta se ejecutaría dos veces.
    expect(config.crons).toBeUndefined()
  })

  it('declara el disparador schedule/v1beta en la función, y solo ese', () => {
    const triggers = config.functions?.[SOURCE]?.experimentalTriggers
    expect(triggers).toEqual([{ type: 'schedule/v1beta' }])
  })

  it('apunta el schedule al identificador de build y no a una `path` pública', () => {
    const entry = config.schedules?.[NAME]
    expect(entry).toBeDefined()
    expect(entry?.function).toBe(IDENTIFIER)
    // Un target `path` expondría el endpoint a internet y obligaría a mantener un secreto.
    expect(entry?.path).toBeUndefined()
  })

  it('mantiene la cadencia diaria en UTC (`15 4 * * *`) y el nombre estable', () => {
    // El nombre es la identidad del schedule: renombrarlo borra su estado y su historial.
    expect(Object.keys(config.schedules ?? {})).toEqual([NAME])
    expect(config.schedules?.[NAME]?.schedule).toBe('15 4 * * *')
    expect(config.schedules?.[NAME]?.timezone).toBe('UTC')
  })
})
