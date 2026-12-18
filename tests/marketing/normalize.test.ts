/**
 * Normalizadores: `(not set)`, rutas públicas, identificadores como texto y
 * dinero en micros / decimales sin coma flotante.
 */

import { describe, expect, it } from 'vitest'

import {
  NOT_SET,
  addMetric,
  addNumeric8,
  clampDimension,
  dedupeRows,
  dim,
  idText,
  micros,
  nonNegativeInt,
  numeric8,
  numericId,
  publicPath,
  rowKey,
} from '../../lib/marketing/normalize'

describe('dimensiones', () => {
  it('sustituye vacíos por (not set) y recorta a 200 caracteres', () => {
    expect(dim('')).toBe(NOT_SET)
    expect(dim('   ')).toBe(NOT_SET)
    expect(dim(null)).toBe(NOT_SET)
    expect(dim(undefined)).toBe(NOT_SET)
    expect(dim('  (not set)  ')).toBe(NOT_SET)
    expect(dim('Madrid   Centro')).toBe('Madrid Centro')
    expect(clampDimension('x'.repeat(250))).toHaveLength(200)
    expect(clampDimension('')).toBe(NOT_SET)
  })
})

describe('rutas públicas', () => {
  it('quita query y fragmento y normaliza la barra inicial', () => {
    expect(publicPath('https://www.danielalopezpsicologa.es/contacto?utm=1#form')).toBe('/contacto')
    expect(publicPath('/contacto/?utm_source=ads')).toBe('/contacto')
    expect(publicPath('contacto')).toBe('/contacto')
    expect(publicPath('//doble//barra//')).toBe('/doble/barra')
    expect(publicPath('')).toBe(NOT_SET)
  })
})

describe('identificadores', () => {
  it('los devuelve siempre como texto', () => {
    expect(idText(1234567890)).toBe('1234567890')
    expect(idText('  abc  ')).toBe('abc')
    expect(idText('')).toBe('-')
    expect(idText('0')).toBe('-')
    expect(numericId('123')).toBe('123')
    expect(numericId('123-456')).toBe('-')
    expect(numericId(undefined)).toBe('-')
  })
})

describe('métricas', () => {
  it('convierte un importe a micros sin pasar por coma flotante', () => {
    expect(micros('1234567')).toBe(1234567000000)
    expect(micros('1234567.89')).toBe(1234567890000)
    expect(micros('0.000001')).toBe(1)
    expect(micros('1.5')).toBe(1500000)
    expect(micros('-1.5')).toBe(-1500000)
    expect(micros(0)).toBe(0)
    expect(micros('')).toBe(0)
    expect(micros('abc')).toBe(0)
    // Exacto justo en el límite del entero seguro (Number.MAX_SAFE_INTEGER).
    expect(micros('9007199254.740991')).toBe(Number.MAX_SAFE_INTEGER)
    expect(() => micros('99999999999999999999')).toThrow(RangeError)
    expect(() => micros('9007199254.740992')).toThrow(RangeError)
  })

  it('formatea decimales como cadena de 8 posiciones', () => {
    expect(numeric8('1.5')).toBe('1.50000000')
    expect(numeric8(2)).toBe('2.00000000')
    expect(numeric8('0.000000005')).toBe('0.00000000') // se trunca, no se redondea
    expect(numeric8('0.000000019')).toBe('0.00000001')
    expect(numeric8('')).toBe('0.00000000')
    expect(numeric8('abc')).toBe('0.00000000')
    expect(numeric8('-0.5')).toBe('-0.50000000')
    expect(addNumeric8('0.10000000', '0.20000000')).toBe('0.30000000')
  })

  it('los contadores nunca son negativos', () => {
    expect(nonNegativeInt('12')).toBe(12)
    expect(nonNegativeInt(-3)).toBe(0)
    expect(nonNegativeInt('1,234')).toBe(1234)
    expect(nonNegativeInt(null)).toBe(0)
  })
})

describe('deduplicación por clave primaria', () => {
  it('suma las métricas de las filas repetidas', () => {
    const rows = [
      { landing_path: '/', channel_group: 'Organic Search', campaign_id: '-', key_events: '1.00000000' },
      { landing_path: '/', channel_group: 'Organic Search', campaign_id: '-', key_events: '2.00000000' },
      { landing_path: '/contacto', channel_group: 'Paid Search', campaign_id: '-', key_events: '5.00000000' },
    ]
    const merged = dedupeRows(rows, ['landing_path', 'channel_group', 'campaign_id'], { sum: ['key_events'] })
    expect(merged).toHaveLength(2)
    expect(merged[0].key_events).toBe('3.00000000')
    expect(merged[1].key_events).toBe('5.00000000')
  })

  it('suma los contadores enteros como enteros (columnas bigint del contrato)', () => {
    const rows = [
      { page_path: '/', views: 10, active_users: 3 },
      { page_path: '/', views: 5, active_users: 2 },
    ]
    const merged = dedupeRows(rows, ['page_path'], { sum: ['views', 'active_users'] })
    expect(merged).toHaveLength(1)
    expect(merged[0].views).toBe('15')
    expect(merged[0].active_users).toBe('5')
    expect(addMetric('20', '5')).toBe('25')
    expect(addMetric('0.50000000', '0.25000000')).toBe('0.75000000')
    expect(addMetric('2', '0.5')).toBe('2.50000000')
  })

  it('la clave de fila distingue valores ausentes de cadenas vacías solo por columna', () => {
    expect(rowKey({ a: '1', b: '2' }, ['a', 'b'])).toBe('1\u00012')
    expect(rowKey({ a: '1', b: undefined }, ['a', 'b'])).toBe('1\u0001')
  })
})
