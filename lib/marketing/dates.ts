/**
 * Fechas y zonas horarias.
 *
 * Regla dura: nunca se resta "24 h" para obtener el día anterior. Todos los
 * cálculos de días se hacen sobre componentes de calendario (UTC) y la
 * conversión a día local usa `Intl` con la zona de la cuenta, de forma que los
 * cambios de horario (DST) no desplazan el día.
 */

export const DEFAULT_TZ = 'Europe/Madrid'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (month < 1 || month > 12) return false
  if (day < 1 || day > 31) return false
  const probe = new Date(Date.UTC(year, month - 1, day))
  return (
    probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
  )
}

export function assertIsoDate(value: string, field = 'fecha'): string {
  if (!isValidIsoDate(value)) {
    throw new Error(`${field} inválida: se espera YYYY-MM-DD`)
  }
  return value
}

/** Día local (`YYYY-MM-DD`) de un instante, en la zona indicada. */
export function localDayOf(instant: Date, timeZone: string = DEFAULT_TZ): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Hora local (0-23) de un instante en la zona indicada. */
export function localHourOf(instant: Date, timeZone: string = DEFAULT_TZ): number {
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    hour12: false,
  })
    .formatToParts(instant)
    .find((part) => part.type === 'hour')?.value
  return Number(hour)
}

export function todayIn(timeZone: string = DEFAULT_TZ, now: Date = new Date()): string {
  return localDayOf(now, timeZone)
}

/** Día anterior al instante dado, en la zona indicada (correcto en DST). */
export function yesterdayIn(timeZone: string = DEFAULT_TZ, now: Date = new Date()): string {
  return addDays(localDayOf(now, timeZone), -1)
}

/** Aritmética de calendario pura sobre la fecha (sin husos ni DST). */
export function addDays(isoDay: string, days: number): string {
  assertIsoDate(isoDay)
  const [year, month, day] = isoDay.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day))
  shifted.setUTCDate(shifted.getUTCDate() + days)
  return shifted.toISOString().slice(0, 10)
}

export function diffDays(from: string, to: string): number {
  assertIsoDate(from)
  assertIsoDate(to)
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000)
}

/** Lista inclusiva de días entre dos fechas ISO. */
export function eachDay(from: string, to: string): string[] {
  const total = diffDays(from, to)
  if (total < 0) return []
  const days: string[] = []
  for (let index = 0; index <= total; index += 1) days.push(addDays(from, index))
  return days
}

/** Días cerrados más recientes: los `count` días que terminan en `reference`. */
export function lastClosedDays(count: number, reference: string, timeZone: string = DEFAULT_TZ): string[] {
  const yesterday = reference === 'today' ? yesterdayIn(timeZone) : reference
  const start = addDays(yesterday, -(count - 1))
  return eachDay(start, yesterday)
}

/**
 * Resuelve un token de fecha de CLI: `today`, `yesterday` o `YYYY-MM-DD`.
 */
export function resolveDayToken(token: string, timeZone: string = DEFAULT_TZ, now: Date = new Date()): string {
  const value = token.trim().toLowerCase()
  if (value === 'today') return todayIn(timeZone, now)
  if (value === 'yesterday' || value === 'ayer') return yesterdayIn(timeZone, now)
  if (value === 'month-start') return `${localDayOf(now, timeZone).slice(0, 8)}01`
  return assertIsoDate(token.trim(), 'fecha')
}

/** Desplazamiento de la zona respecto a UTC, en minutos, para un instante dado. */
export function timeZoneOffsetMinutes(instant: Date, timeZone: string = DEFAULT_TZ): number {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(instant)
    .find((part) => part.type === 'timeZoneName')?.value
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(formatted ?? '')
  if (!match) return 0
  const sign = match[1] === '-' ? -1 : 1
  return sign * (Number(match[2]) * 60 + Number(match[3]))
}

/** Instante UTC correspondiente a la medianoche local de un día. */
export function startOfLocalDayUtc(isoDay: string, timeZone: string = DEFAULT_TZ): Date {
  assertIsoDate(isoDay)
  const naive = new Date(`${isoDay}T00:00:00Z`)
  const offset = timeZoneOffsetMinutes(naive, timeZone)
  return new Date(naive.getTime() - offset * 60_000)
}
