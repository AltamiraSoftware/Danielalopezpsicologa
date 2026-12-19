#!/usr/bin/env node
/**
 * Genera `lib/marketing/types.generated.ts` a partir del contrato `docs/Daniela_v2.sql`.
 *
 * El contrato SQL es la fuente única de verdad del esquema: este script lo parsea
 * (tablas, columnas, vistas y funciones) y emite los tipos TypeScript + el tipo
 * `Database` que consume `@supabase/supabase-js`.
 *
 * Uso:
 *   node scripts/generate-marketing-types.mjs            # escribe el fichero
 *   node scripts/generate-marketing-types.mjs --check    # falla si está desactualizado
 *
 * No editar a mano `lib/marketing/types.generated.ts`.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
export const SQL_PATH = resolve(ROOT, 'docs/Daniela_v2.sql')
export const OUT_PATH = resolve(ROOT, 'lib/marketing/types.generated.ts')

/** Divide un cuerpo SQL por comas de primer nivel (respeta paréntesis y comillas). */
export function splitTopLevel(body) {
  const parts = []
  let depth = 0
  let quote = null
  let current = ''
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (quote) {
      current += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
      continue
    }
    if (ch === '(') depth += 1
    if (ch === ')') depth -= 1
    if (ch === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

/** Extrae el cuerpo entre paréntesis que abre en `openIndex`. */
function readParenBody(sql, openIndex) {
  let depth = 0
  let quote = null
  for (let i = openIndex; i < sql.length; i += 1) {
    const ch = sql[i]
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return { body: sql.slice(openIndex + 1, i), end: i }
    }
  }
  throw new Error('paréntesis sin cerrar en el contrato SQL')
}

const TS_TYPES = {
  bigint: 'number',
  integer: 'number',
  int: 'number',
  numeric: 'number',
  'double precision': 'number',
  real: 'number',
  text: 'string',
  varchar: 'string',
  date: 'string',
  timestamptz: 'string',
  timestamp: 'string',
  boolean: 'boolean',
  jsonb: 'unknown',
}

function tsTypeOf(sqlType) {
  const base = sqlType.toLowerCase().replace(/\(.*/, '').trim()
  const mapped = TS_TYPES[base]
  if (!mapped) throw new Error(`tipo SQL no soportado: ${sqlType}`)
  return mapped
}

/** camelCase → PascalCase */
const pascal = (value) => value.replace(/(^|_)([a-z0-9])/g, (_, __, c) => c.toUpperCase())

/** Parsea el contrato completo. Exportado para los tests de integridad. */
export function parseContract(sql) {
  // Los comentarios de línea se descartan antes de partir por comas: un `--` con
  // comas dentro (explicando una columna) rompería el troceado de la tabla.
  const source = sql.replace(/--[^\n]*/g, '')
  const tables = []
  const tableRe = /create table if not exists public\.(\w+)\s*\(/g
  let match
  while ((match = tableRe.exec(source))) {
    const name = match[1]
    const { body } = readParenBody(source, match.index + match[0].length - 1)
    const columns = []
    const primaryKey = []
    for (const part of splitTopLevel(body)) {
      const lower = part.toLowerCase()
      if (/^(primary key|foreign key|unique|check|constraint|exclude)\b/.test(lower)) {
        const pk = /^primary key\s*\((.*)\)$/s.exec(part)
        if (pk) primaryKey.push(...splitTopLevel(pk[1]).map((c) => c.trim()))
        continue
      }
      const colMatch = /^("?)(\w+)\1\s+([\s\S]+)$/.exec(part)
      if (!colMatch) throw new Error(`columna no reconocida en ${name}: ${part}`)
      const column = colMatch[2]
      const rest = colMatch[3]
      const typeMatch =
        /^(double precision|timestamp with(?:out)? time zone|[a-z]+(?:\s*\([^)]*\))?)/i.exec(rest)
      if (!typeMatch) throw new Error(`tipo no reconocido en ${name}.${column}`)
      const generated = /generated always as/i.test(rest)
      const identity = /generated always as identity/i.test(rest)
      columns.push({
        name: column,
        sqlType: typeMatch[1].trim(),
        tsType: tsTypeOf(typeMatch[1]),
        notNull: /\bnot null\b/i.test(rest) || /\bprimary key\b/i.test(rest),
        hasDefault: /\bdefault\b/i.test(rest),
        generated: generated && !identity,
        identity,
      })
    }
    for (const col of columns) {
      if (primaryKey.includes(col.name)) col.notNull = true
    }
    tables.push({ name, columns, primaryKey })
  }

  const views = []
  const viewRe = /create or replace view public\.(\w+)[\s\S]*?from public\.(\w+)\s+f\b/g
  while ((match = viewRe.exec(source))) {
    views.push({ name: match[1], source: match[2] })
  }

  const functions = []
  const fnRe = /create or replace function public\.(\w+)\(([^)]*)\)/g
  while ((match = fnRe.exec(source))) {
    const args = match[2]
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean)
      .map((a) => {
        const m = /^(p_\w+)\s+([a-z]+)(?:\s*\([^)]*\))?(\s+default\s+[\s\S]+)?$/i.exec(a)
        if (!m) throw new Error(`argumento no reconocido en ${match[1]}: ${a}`)
        return {
          name: m[1],
          tsType: tsTypeOf(m[2]),
          hasDefault: Boolean(m[3]),
        }
      })
    functions.push({ name: match[1], args })
  }

  return { tables, views, functions }
}

const HEADER = (hash) => `/**
 * AUTO-GENERADO por scripts/generate-marketing-types.mjs — NO EDITAR A MANO.
 * Fuente: docs/Daniela_v2.sql
 * sha256 del contrato: ${hash}
 * Regenerar: npm run marketing:types
 */

/* eslint-disable */
`

export function renderTypes(sql) {
  const hash = createHash('sha256').update(sql).digest('hex')
  const { tables, views, functions } = parseContract(sql)
  const out = [HEADER(hash)]

  const rowTypeName = (name) => `${pascal(name.replace(/^mkt_/, 'mkt_'))}Row`.replace('MktMkt', 'Mkt')

  for (const table of tables) {
    const base = pascal(table.name)
    out.push(`export type ${base}Row = {`)
    for (const col of table.columns) {
      const optional = col.notNull ? '' : ' | null'
      out.push(`  ${col.name}: ${col.tsType}${optional}`)
    }
    out.push('}\n')

    out.push(`export type ${base}Insert = {`)
    for (const col of table.columns) {
      if (col.generated) continue
      const optional = col.identity || col.hasDefault || !col.notNull ? '?' : ''
      const nullable = col.notNull ? '' : ' | null'
      out.push(`  ${col.name}${optional}: ${col.tsType}${nullable}`)
    }
    out.push('}\n')
  }

  const byName = new Map(tables.map((t) => [t.name, t]))
  for (const view of views) {
    const base = pascal(view.name)
    const source = byName.get(view.source)
    if (!source) throw new Error(`vista ${view.name} apunta a tabla desconocida ${view.source}`)
    out.push(`export type ${base}Row = {`)
    out.push('  day: string')
    out.push('  account_id: string')
    out.push('  currency: string | null')
    out.push('  limited: boolean')
    out.push('  finished_at: string | null')
    for (const col of source.columns) {
      const optional = col.notNull ? '' : ' | null'
      out.push(`  ${col.name}: ${col.tsType}${optional}`)
    }
    out.push('}\n')
  }

  for (const fn of functions) {
    const base = pascal(fn.name)
    out.push(`export type ${base}Args = {`)
    for (const arg of fn.args) {
      out.push(`  ${arg.name}${arg.hasDefault ? '?' : ''}: ${arg.tsType}`)
    }
    out.push('}\n')
  }

  const tableEntries = tables
    .map((t) => {
      const base = pascal(t.name)
      return `      ${t.name}: { Row: ${base}Row; Insert: ${base}Insert; Update: Partial<${base}Insert>; Relationships: [] }`
    })
    .join('\n')

  const viewEntries = views
    .map((v) => {
      const base = pascal(v.name)
      return `      ${v.name}: { Row: ${base}Row; Relationships: [] }`
    })
    .join('\n')

  const functionEntries = functions
    .map((f) => {
      const base = pascal(f.name)
      return `      ${f.name}: { Args: ${base}Args; Returns: undefined }`
    })
    .join('\n')

  out.push(`export type Database = {
  __InternalSupabase: { PostgrestVersion: '12' }
  public: {
    Tables: {
${tableEntries}
    }
    Views: {
${viewEntries}
    }
    Functions: {
${functionEntries}
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}
`)

  out.push(`export const CONTRACT_SHA256 = '${hash}'
export const CONTRACT_DATASETS = [
${tables
  .filter((t) => t.name.startsWith('mkt_') && !['mkt_runs', 'mkt_quality', 'mkt_outcomes'].includes(t.name))
  .map((t) => `  '${t.name.replace(/^mkt_/, '')}',`)
  .join('\n')}
] as const
`)

  return out.join('\n')
}

function main() {
  const sql = readFileSync(SQL_PATH, 'utf8')
  const rendered = renderTypes(sql)
  const check = process.argv.includes('--check')
  if (check) {
    const current = readFileSync(OUT_PATH, 'utf8')
    if (current !== rendered) {
      console.error('FALLO: lib/marketing/types.generated.ts está desactualizado respecto al contrato.')
      process.exit(1)
    }
    console.log('OK: tipos generados al día con docs/Daniela_v2.sql')
    return
  }
  writeFileSync(OUT_PATH, rendered)
  const hash = createHash('sha256').update(sql).digest('hex')
  console.log(`OK: ${OUT_PATH} (contrato sha256 ${hash.slice(0, 12)}…)`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main()
}
