/**
 * Carga de ficheros de entorno para la CLI (Next solo lee `.env.local`).
 *
 * El propietario mantiene las credenciales locales en `env.local`, sin punto, y
 * con separador `:` — formato que ni Next ni `node --env-file` aceptan. Este
 * cargador entiende `=` y `:` indistintamente, comillas y `\n` literales (la
 * clave privada del service account llega así), y **nunca imprime valores**.
 *
 * Las variables ya presentes en `process.env` no se sobrescriben.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const DEFAULT_ENV_FILES = ['.env', '.env.local', 'env.local', '.env.development.local'] as const

/** Parsea el contenido de un fichero tipo .env. Devuelve solo pares clave/valor. */
export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line
    const separatorIndex = withoutExport.search(/[=:]/)
    if (separatorIndex <= 0) continue
    const key = withoutExport.slice(0, separatorIndex).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    const rawValue = withoutExport.slice(separatorIndex + 1).trim()
    result[key] = rawValue
  }
  return result
}

export type LoadedEnvFile = { file: string; keys: string[] }

/**
 * Carga los ficheros existentes en `target` (por defecto `process.env`).
 * Devuelve qué ficheros se leyeron y qué claves aportaron (nombres, sin valores).
 */
export function loadEnvFiles(
  options: { cwd?: string; files?: readonly string[]; target?: Record<string, string | undefined> } = {},
): LoadedEnvFile[] {
  const cwd = options.cwd ?? process.cwd()
  const target = options.target ?? process.env
  const files = options.files ?? DEFAULT_ENV_FILES
  const loaded: LoadedEnvFile[] = []

  for (const file of files) {
    let content: string
    try {
      content = readFileSync(resolve(cwd, file), 'utf8')
    } catch {
      continue
    }
    const parsed = parseEnvFile(content)
    const keys: string[] = []
    for (const [key, value] of Object.entries(parsed)) {
      if (target[key] == null || target[key] === '') {
        target[key] = value
        keys.push(key)
      }
    }
    loaded.push({ file, keys })
  }

  return loaded
}
