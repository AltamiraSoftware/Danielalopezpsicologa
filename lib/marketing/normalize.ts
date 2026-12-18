/**
 * Normalizadores de valores de Google → contrato `mkt_*`.
 *
 * Objetivos:
 * - dimensiones ausentes o vacías → `(not set)` (nunca cadenas vacías, el
 *   contrato exige longitud >= 1);
 * - rutas públicas sin query string ni fragmento;
 * - identificadores siempre como texto;
 * - dinero en micros enteros y métricas decimales como cadena (nunca `float`
 *   para columnas `numeric(24,8)`, para no perder precisión en el redondeo).
 */

export const NOT_SET = '(not set)'
export const MAX_DIMENSION_LENGTH = 200

/** Dimensión de texto: recorta, colapsa espacios y sustituye vacíos por `(not set)`. */
export function dim(value: unknown): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value)
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length === 0 ? NOT_SET : clampDimension(clean)
}

/** Recorta a la longitud máxima del contrato (200). */
export function clampDimension(value: string): string {
  const clean = value.trim()
  if (clean.length === 0) return NOT_SET
  return clean.length <= MAX_DIMENSION_LENGTH ? clean : clean.slice(0, MAX_DIMENSION_LENGTH)
}

/**
 * Ruta pública: descarta query y fragmento, fuerza barra inicial.
 * `https://x.es/contacto?utm=1#form` → `/contacto`
 */
export function publicPath(value: unknown): string {
  const raw = dim(value)
  if (raw === NOT_SET) return NOT_SET
  let path = raw
  const schemeMatch = /^[a-z][a-z0-9+.-]*:\/\/[^/]*(\/.*)?$/i.exec(raw)
  if (schemeMatch) path = schemeMatch[1] ?? '/'
  path = path.split('#')[0].split('?')[0]
  if (!path.startsWith('/')) path = `/${path}`
  path = path.replace(/\/{2,}/g, '/')
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
  return clampDimension(path)
}

/** Identificador como texto: vacío → `-` (el contrato lo exige para "sin dato"). */
export function idText(value: unknown): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value)
  const clean = text.trim()
  if (clean.length === 0 || clean === '0') return '-'
  return clampDimension(clean)
}

/** Identificador numérico de Google Ads (siempre dígitos). */
export function numericId(value: unknown): string {
  const text = idText(value)
  if (text === '-') return text
  return /^\d+$/.test(text) ? text : '-'
}

/** Entero no negativo; cualquier valor no numérico o negativo → 0. */
export function nonNegativeInt(value: unknown): number {
  if (value == null || value === '') return 0
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''))
  if (!Number.isFinite(parsed) || parsed <= 0) return 0
  return Math.round(parsed)
}

/**
 * Micros de moneda a entero. Google Ads devuelve `cost_micros` como entero,
 * pero algunos campos llegan como decimal; se resuelve con `BigInt` para no
 * pasar por coma flotante.
 */
export function micros(value: unknown): number {
  if (value == null || value === '') return 0
  const text = String(value).trim()
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) return 0
  const [, sign, whole, fraction = ''] = match
  const rounded = BigInt(whole + fraction.slice(0, 6).padEnd(6, '0'))
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('coste en micros fuera del rango seguro de JavaScript')
  }
  const result = Number(rounded)
  return sign === '-' ? -result : result
}

/**
 * Entero no negativo como cadena canónica (sin `Number`, para no perder
 * precisión en valores que superan 2^53). Se usa con las columnas `bigint` de
 * Google Ads (`impressions`, `clicks`, `cost_micros`): el valor original se
 * conserva dígito a dígito porque nunca pasa por coma flotante.
 * La parte decimal se trunca hacia cero, igual que un cast a `bigint`.
 */
export function integerText(value: unknown): string {
  if (value == null || value === '') return '0'
  const text = String(value).trim().replace(/,/g, '')
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) return '0'
  const [, sign, whole] = match
  const digits = whole.replace(/^0+(?=\d)/, '')
  // Las métricas del contrato son no negativas: un negativo se satura a 0.
  if (sign === '-' && /[1-9]/.test(digits)) return '0'
  return digits
}

/**
 * Decimal para columnas `numeric(24,8)` devuelto como cadena con 8 decimales.
 * Sin aritmética de coma flotante: se trabaja sobre el texto.
 */
export function numeric8(value: unknown): string {
  if (value == null || value === '') return '0.00000000'
  const text = String(value).trim()
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text)
  if (!match || (match[2] === '' && (match[3] ?? '') === '')) return '0.00000000'
  const [, sign, whole = '', fraction = ''] = match
  const padded = (fraction + '00000000').slice(0, 8)
  const normalizedWhole = (whole === '' ? '0' : whole).replace(/^0+(?=\d)/, '')
  return `${sign === '-' && /[1-9]/.test(normalizedWhole + padded) ? '-' : ''}${normalizedWhole}.${padded}`
}

/** Suma de dos decimales en formato cadena (para agregar en memoria). */
export function addNumeric8(a: string, b: string): string {
  return numeric8((Number(a) + Number(b)).toFixed(8))
}

/**
 * Suma una métrica conservando su naturaleza: las columnas `bigint` del
 * contrato (`views`, `active_users`, `impressions`, `cost_micros`…) rechazan un
 * valor con decimales, así que dos enteros se suman como enteros y solo se pasa
 * a `numeric(24,8)` cuando alguno de los sumandos es decimal.
 */
export function addMetric(a: string, b: string): string {
  const left = a.trim()
  const right = b.trim()
  if (/^-?\d+$/.test(left) && /^-?\d+$/.test(right)) {
    return (BigInt(left) + BigInt(right)).toString()
  }
  return addNumeric8(left, right)
}

/**
 * Formato compacto de una métrica para el resumen del CLI:
 * `3.00000000` → `3`, `1.25000000` → `1.25`, `20` → `20`.
 */
export function displayMetric(value: string): string {
  const text = value.trim()
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return text
  if (!text.includes('.')) return text
  const trimmed = text.replace(/0+$/, '').replace(/\.$/, '')
  return trimmed === '' || trimmed === '-' ? '0' : trimmed
}

/** Clave estable de una fila a partir de las columnas de la clave primaria. */
export function rowKey(row: Record<string, unknown>, keyColumns: readonly string[]): string {
  return keyColumns.map((column) => String(row[column] ?? '')).join('\u0001')
}

export type MergeStrategy = { sum?: readonly string[]; first?: readonly string[] }

/**
 * Agrupa filas por la clave de la clave primaria y combina las métricas.
 * Se usa antes del `upsert`: si la API devuelve la misma combinación de
 * dimensiones dos veces, se suma una única vez en vez de pisarse.
 */
export function dedupeRows<T extends Record<string, unknown>>(
  rows: readonly T[],
  keyColumns: readonly string[],
  strategy: MergeStrategy = {},
): T[] {
  const sum = strategy.sum ?? []
  const first = strategy.first ?? []
  const merged = new Map<string, T>()
  for (const row of rows) {
    const key = rowKey(row, keyColumns)
    const current = merged.get(key)
    if (!current) {
      merged.set(key, { ...row })
      continue
    }
    const target = current as Record<string, unknown>
    for (const column of sum) {
      target[column] = addMetric(String(target[column] ?? '0'), String(row[column] ?? '0'))
    }
    for (const column of first) {
      if (target[column] == null || target[column] === NOT_SET) target[column] = row[column]
    }
  }
  return Array.from(merged.values())
}
