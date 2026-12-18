/**
 * Carga de ficheros de entorno para la CLI (Next solo lee `.env.local`).
 *
 * El propietario mantiene las credenciales locales en `env.local`, sin punto, y
 * con separador `:` — formato que ni Next ni `node --env-file` aceptan. Este
 * cargador entiende `=` y `:` indistintamente, comillas y `\n` literales (la
 * clave privada del service account llega así), y **nunca imprime valores**.
 *
 * Reglas:
 * - El orden de `DEFAULT_ENV_FILES` es el de **precedencia**: gana el primero, y
 *   `.env.local` (el fichero que usa Next) va antes que `.env`. Las variables ya
 *   presentes en `process.env` no se sobrescriben nunca.
 * - Si dos ficheros definen la misma variable con **valores distintos**, se
 *   registra un conflicto: se informa del nombre de la variable y de los
 *   ficheros implicados, jamás de los valores.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Orden de precedencia (el primero gana). */
export const DEFAULT_ENV_FILES = ['.env.local', 'env.local', '.env.development.local', '.env'] as const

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

/** Variable definida en varios ficheros con valores distintos (sin valores). */
export type EnvFileConflict = { variable: string; files: string[] }

export type LoadedEnvFiles = {
  /** Ficheros leídos, en orden de precedencia. */
  files: LoadedEnvFile[]
  /** Variables repetidas con valores distintos entre ficheros. */
  conflicts: EnvFileConflict[]
  /** Orden de precedencia aplicado. */
  precedence: readonly string[]
}

/**
 * Carga los ficheros existentes en `target` (por defecto `process.env`).
 * Devuelve qué ficheros se leyeron, qué claves aportaron (nombres, sin valores)
 * y los conflictos detectados entre ficheros.
 */
export function loadEnvFiles(
  options: { cwd?: string; files?: readonly string[]; target?: Record<string, string | undefined> } = {},
): LoadedEnvFiles {
  const cwd = options.cwd ?? process.cwd()
  const target = options.target ?? process.env
  const files = options.files ?? DEFAULT_ENV_FILES
  const loaded: LoadedEnvFile[] = []
  /** Valor con el que quedó cada variable y el fichero que lo aportó. */
  const origins = new Map<string, { file: string; value: string }>()
  const conflicts = new Map<string, string[]>()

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
      const previous = origins.get(key)
      if (previous && previous.value !== value) {
        const entry = conflicts.get(key) ?? [previous.file]
        if (!entry.includes(file)) entry.push(file)
        conflicts.set(key, entry)
      }
      if (target[key] == null || target[key] === '') {
        target[key] = value
        keys.push(key)
      }
      if (!previous) origins.set(key, { file, value })
    }
    loaded.push({ file, keys })
  }

  return {
    files: loaded,
    conflicts: Array.from(conflicts.entries()).map(([variable, involved]) => ({ variable, files: involved })),
    precedence: files,
  }
}
