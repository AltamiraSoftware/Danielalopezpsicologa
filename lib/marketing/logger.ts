/**
 * Registro de actividad de la integración.
 *
 * Salida en líneas JSON, sin valores de secretos ni datos personales. El
 * contexto que se adjunta pasa siempre por `redact`, que elimina cualquier
 * campo sensible por nombre.
 */

export type LogContext = Record<string, unknown>

export type Logger = {
  info: (message: string, context?: LogContext) => void
  warn: (message: string, context?: LogContext) => void
  error: (message: string, context?: LogContext) => void
}

const SENSITIVE_KEY = /(key|secret|token|password|authorization|email|phone|nombre|name|private)/i

export function redact(context: LogContext = {}): LogContext {
  const clean: LogContext = {}
  for (const [key, value] of Object.entries(context)) {
    if (SENSITIVE_KEY.test(key)) {
      clean[key] = '[oculto]'
      continue
    }
    clean[key] = value
  }
  return clean
}

export function createLogger(options: { verbose?: boolean; write?: (line: string) => void } = {}): Logger {
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`))
  const emit = (level: 'info' | 'warn' | 'error', message: string, context?: LogContext) => {
    if (level === 'info' && options.verbose === false) return
    write(JSON.stringify({ level, message, ...redact(context) }))
  }
  return {
    info: (message, context) => emit('info', message, context),
    warn: (message, context) => emit('warn', message, context),
    error: (message, context) => emit('error', message, context),
  }
}

/** Logger que acumula en memoria: usado por los tests y por el endpoint de cron. */
export function createMemoryLogger(): Logger & { lines: Array<{ level: string; message: string; context: LogContext }> } {
  const lines: Array<{ level: string; message: string; context: LogContext }> = []
  const push = (level: string, message: string, context?: LogContext) => {
    lines.push({ level, message, context: redact(context) })
  }
  return {
    lines,
    info: (message, context) => push('info', message, context),
    warn: (message, context) => push('warn', message, context),
    error: (message, context) => push('error', message, context),
  }
}
