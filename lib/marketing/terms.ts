/**
 * Clasificador de términos de búsqueda de Google Ads.
 *
 * El contrato `mkt_ads_terms` solo admite cinco categorías y agrupa por
 * (campaña, grupo, categoría). La clasificación se hace en memoria, sin enviar
 * el término completo a la base de datos: así no se almacena la consulta literal
 * de ninguna persona (puede contener datos personales o de salud).
 *
 * Orden de decisión: marca → local → informativa → comercial → otra.
 * Se comparan textos normalizados (minúsculas y sin acentos).
 */

export const TERM_CATEGORIES = ['brand', 'local', 'informational', 'commercial', 'other'] as const
export type TermCategory = (typeof TERM_CATEGORIES)[number]

/** Términos que identifican la marca (nombre de la profesional y del sitio). */
export const BRAND_TERMS = [
  'daniela lopez',
  'daniela lópez',
  'danielalopez',
  'daniela lopez psicologa',
  'daniela lopez psicóloga',
  'lopez psicologa',
  'lópez psicóloga',
] as const

/** Señales de búsqueda local. */
export const LOCAL_TERMS = [
  'madrid',
  'chamberi',
  'chamberí',
  'moncloa',
  'tetuan',
  'tetuán',
  'salamanca',
  'cerca de mi',
  'cerca de mí',
  'a domicilio',
  'en mi zona',
] as const

/** Señales de intención informativa (el usuario busca entender, no contratar). */
export const INFORMATIONAL_TERMS = [
  'que es',
  'qué es',
  'como ',
  'cómo ',
  'por que',
  'por qué',
  'sintomas',
  'síntomas',
  'tipos de',
  'diferencia',
  'es normal',
  'significa',
  'cuando ',
  'cuándo ',
  'cuanto dura',
  'cuánto dura',
  'fases',
] as const

/** Señales de intención comercial (precio, contratación, comparación). */
export const COMMERCIAL_TERMS = [
  'precio',
  'precios',
  'tarifa',
  'tarifas',
  'coste',
  'costo',
  'cuanto cuesta',
  'cuánto cuesta',
  'barato',
  'economico',
  'económico',
  'mejor',
  'opiniones',
  'reservar',
  'cita',
  'pedir hora',
  'consulta',
  'sesion',
  'sesión',
  'terapia',
  'psicologo',
  'psicólogo',
  'psicologa',
  'psicóloga',
  'online',
  'presencial',
] as const

/** Minúsculas, sin acentos, espacios colapsados. */
export function normalizeTerm(term: string): string {
  return term
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

const matches = (haystack: string, needles: readonly string[]) =>
  needles.some((needle) => haystack.includes(normalizeTerm(needle)))

export function classifySearchTerm(term: string): TermCategory {
  const text = normalizeTerm(term)
  if (text.length === 0) return 'other'
  if (matches(text, BRAND_TERMS)) return 'brand'
  if (matches(text, LOCAL_TERMS)) return 'local'
  if (matches(text, INFORMATIONAL_TERMS)) return 'informational'
  if (matches(text, COMMERCIAL_TERMS)) return 'commercial'
  return 'other'
}
