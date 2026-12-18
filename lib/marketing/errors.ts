/**
 * Errores de la capa de marketing.
 *
 * Regla: los mensajes de error nunca llevan secretos ni datos personales.
 * Cualquier texto que venga de una API externa pasa por `sanitizeMessage` antes
 * de registrarse.
 */

export type MarketingErrorCode =
  | 'CONFIG_MISSING'
  | 'CONFIG_INVALID'
  | 'UNSUPPORTED_DATASET'
  | 'API_ERROR'
  | 'API_LIMIT'
  | 'SCHEMA_MISMATCH'
  | 'EMPTY_RESPONSE'
  | 'RUN_CLOSED'
  | 'STALE_RUN'
  | 'REVIEW_EMPTY'
  | 'ROW_COUNT_MISMATCH'
  | 'RUN_CHANGED'
  | 'TOTALS_MISMATCH'
  | 'WRITE_ERROR'

/** Códigos que la base de datos lanza con `raise exception` en el contrato. */
export const DB_ERROR_CODES = [
  'RUN_CLOSED',
  'STALE_RUN',
  'REVIEW_EMPTY',
  'ROW_COUNT_MISMATCH',
  'RUN_CHANGED',
] as const

export type DbErrorCode = (typeof DB_ERROR_CODES)[number]

export type MarketingErrorDetails = Record<string, string | number | boolean | null>

export class MarketingError extends Error {
  readonly code: MarketingErrorCode
  readonly retryable: boolean
  readonly details: MarketingErrorDetails
  declare cause?: unknown

  constructor(
    code: MarketingErrorCode,
    message: string,
    options: { retryable?: boolean; details?: MarketingErrorDetails; cause?: unknown } = {},
  ) {
    super(sanitizeMessage(message))
    this.name = 'MarketingError'
    this.code = code
    this.retryable = options.retryable ?? false
    this.details = options.details ?? {}
    if (options.cause !== undefined) this.cause = options.cause
  }
}

export function isMarketingError(value: unknown): value is MarketingError {
  return value instanceof MarketingError
}

/**
 * Convierte un error de PostgREST/Supabase en `MarketingError`, reconociendo los
 * códigos que emite el contrato SQL.
 */
export function fromPostgrestError(error: {
  message?: string | null
  code?: string | null
  details?: string | null
}): MarketingError {
  const message = error.message ?? 'error de PostgREST'
  const dbCode = DB_ERROR_CODES.find((code) => message.includes(code))
  if (dbCode) {
    return new MarketingError(dbCode, dbCode, { details: { dbCode: error.code ?? null } })
  }
  return new MarketingError('WRITE_ERROR', message, { details: { dbCode: error.code ?? null } })
}

/**
 * Limpia un mensaje para poder registrarlo: corta URLs largas (pueden llevar
 * tokens en query string) y colapsa espacios.
 */
export function sanitizeMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S{40,}/g, '[url]')
    .replace(/\b(Bearer|ya29\.)[\w.\-]{10,}/gi, '[token]')
    .replace(/-----BEGIN[\s\S]*?-----END[^-]*-----/g, '[clave]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400)
}

/** Envuelve un error desconocido en `MarketingError`. */
export function asMarketingError(
  value: unknown,
  code: MarketingErrorCode = 'API_ERROR',
  retryable = false,
): MarketingError {
  if (isMarketingError(value)) return value
  const message = value instanceof Error ? value.message : String(value)
  return new MarketingError(code, message, { retryable, cause: value })
}
