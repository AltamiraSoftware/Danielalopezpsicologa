/**
 * Fechas y zonas horarias: los cambios de hora no pueden desplazar el día ni
 * duplicar/omitir días en un rango.
 */

import { describe, expect, it } from 'vitest'

import {
  addDays,
  diffDays,
  eachDay,
  lastClosedDays,
  localDayOf,
  localHourOf,
  resolveDayToken,
  startOfLocalDayUtc,
  timeZoneOffsetMinutes,
  yesterdayIn,
} from '../../lib/marketing/dates'

const TZ = 'Europe/Madrid'

describe('aritmética de días', () => {
  it('cuenta los días de calendario aunque haya cambio de hora (marzo y octubre)', () => {
    // 2026-03-29: adelanto (02:00 → 03:00). 2026-10-25: atraso.
    expect(eachDay('2026-03-28', '2026-03-30')).toEqual(['2026-03-28', '2026-03-29', '2026-03-30'])
    expect(eachDay('2026-10-24', '2026-10-26')).toEqual(['2026-10-24', '2026-10-25', '2026-10-26'])
    expect(diffDays('2026-03-28', '2026-03-30')).toBe(2)
    expect(diffDays('2026-10-24', '2026-10-26')).toBe(2)
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30')
    expect(addDays('2026-10-25', -1)).toBe('2026-10-24')
  })

  it('nunca resta 24 h para obtener el día anterior', () => {
    // 00:30 UTC del 29 de marzo ya es 02:30 local del 29 (CEST): el día anterior es el 28.
    expect(yesterdayIn(TZ, new Date('2026-03-29T00:30:00Z'))).toBe('2026-03-28')
    // El atraso de octubre ocurre a la 01:00 UTC (03:00 CEST → 02:00 CET), así que
    // las 22:30 UTC del 25 ya son las 23:30 CET del 25: el día anterior es el 24.
    expect(yesterdayIn(TZ, new Date('2026-10-25T22:30:00Z'))).toBe('2026-10-24')
    // Antes del atraso (00:30 UTC = 02:30 CEST del 25) el día anterior también es el 24.
    expect(yesterdayIn(TZ, new Date('2026-10-25T00:30:00Z'))).toBe('2026-10-24')
    // 22:30 UTC del 24 (00:30 CEST del 25): el día local ya ha cambiado.
    expect(localDayOf(new Date('2026-10-24T22:30:00Z'), TZ)).toBe('2026-10-25')
    // 00:00 UTC del 29 de marzo son las 01:00 locales del 29.
    expect(localDayOf(new Date('2026-03-29T00:00:00Z'), TZ)).toBe('2026-03-29')
  })

  it('la medianoche local cambia de desplazamiento sin cambiar de día', () => {
    expect(startOfLocalDayUtc('2026-03-29', TZ).toISOString()).toBe('2026-03-28T23:00:00.000Z')
    expect(startOfLocalDayUtc('2026-03-30', TZ).toISOString()).toBe('2026-03-29T22:00:00.000Z')
    expect(timeZoneOffsetMinutes(new Date('2026-01-15T12:00:00Z'), TZ)).toBe(60)
    expect(timeZoneOffsetMinutes(new Date('2026-07-15T12:00:00Z'), TZ)).toBe(120)
  })

  it('lastClosedDays termina siempre en el día anterior', () => {
    expect(lastClosedDays(3, '2026-03-29')).toEqual(['2026-03-27', '2026-03-28', '2026-03-29'])
    expect(lastClosedDays(7, '2026-11-01')).toEqual([
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
    ])
  })

  it('la ventana del cron cae a las 05:15 locales todo el año', () => {
    // vercel.json programa 03:15 y 04:15 UTC: en verano vale la primera, en invierno la segunda.
    expect(localHourOf(new Date('2026-07-15T03:15:00Z'), TZ)).toBe(5)
    expect(localHourOf(new Date('2026-01-15T04:15:00Z'), TZ)).toBe(5)
    expect(localHourOf(new Date('2026-01-15T03:15:00Z'), TZ)).toBe(4)
    expect(localHourOf(new Date('2026-07-15T04:15:00Z'), TZ)).toBe(6)
  })

  it('resuelve tokens de fecha', () => {
    const now = new Date('2026-05-01T10:00:00Z')
    expect(resolveDayToken('yesterday', TZ, now)).toBe('2026-04-30')
    expect(resolveDayToken('ayer', TZ, now)).toBe('2026-04-30')
    expect(resolveDayToken('today', TZ, now)).toBe('2026-05-01')
    expect(resolveDayToken('month-start', TZ, now)).toBe('2026-05-01')
    expect(resolveDayToken('2026-05-01', TZ, now)).toBe('2026-05-01')
    expect(() => resolveDayToken('01/05/2026', TZ, now)).toThrow()
  })
})
