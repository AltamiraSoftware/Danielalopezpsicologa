// @vitest-environment node
/**
 * Conciliación de conversiones GA4 ↔ Supabase (Tarea 1.6.14-B).
 *
 * Reglas que se protegen aquí y que no pueden volver a romperse:
 *
 * 1. Un envío de formulario se cuenta UNA vez, aunque llegue con dos nombres
 *    (`form_submit` en GA4 y `lead_form_success` en el dataLayer).
 * 2. El clic de WhatsApp, el formulario de contacto y la llamada gratuita no se
 *    mezclan en el mismo número.
 * 3. Los «18 formularios» del informe histórico eran un proxy del embudo
 *    (clic + apertura + intento), no envíos correctos.
 *
 * Los datos son los de GA4 del 20-nov al 17-dic: `click_whatsapp` 19,
 * `click_contact_form` 8 y `form_submit` 4.
 */

import { describe, expect, it } from 'vitest'

import {
  CONTACT_FORM_ALIAS,
  FREE_CALL_ALIAS,
  FORM_EVENT,
  FORM_NAME_PARAM,
  WHATSAPP_EVENT,
  countConversions,
  legacyFormProxy,
  type ConversionRow,
} from '../../lib/marketing/conversions'

const GA4_NOV_DIC: ConversionRow[] = [
  { event_name: WHATSAPP_EVENT, event_count: 19 },
  { event_name: 'click_contact_form', event_count: 8 },
  { event_name: FORM_EVENT, event_count: 4 },
]

describe('conversiones · recuento conciliado', () => {
  it('separa WhatsApp y formulario y no confunde el clic del CTA con un envío', () => {
    const report = countConversions(GA4_NOV_DIC)

    expect(report.whatsapp).toBe(19)
    // `click_contact_form` (8) es un clic en el CTA interno, no un envío.
    expect(report.formRequests).toBe(4)
    // Sin `form_name` no hay atribución: se quedan como no atribuidos.
    expect(report.contactForm).toBe(0)
    expect(report.freeCall).toBe(0)
    expect(report.unattributedForms).toBe(4)
    expect(report.primary).toBe(23)
  })

  it('no suma dos veces cuando GTM envía también el nombre del dataLayer', () => {
    // Escenario futuro/alternativo: llegan el nombre de GA4 y el del dataLayer.
    const rows: ConversionRow[] = [
      { event_name: WHATSAPP_EVENT, event_count: 19 },
      { event_name: FORM_EVENT, event_count: 4 },
      { event_name: CONTACT_FORM_ALIAS, event_count: 4 },
      { event_name: FREE_CALL_ALIAS, event_count: 1 },
    ]
    const report = countConversions(rows)

    expect(report.formRequests).toBe(4)
    expect(report.contactForm).toBe(0)
    expect(report.unattributedForms).toBe(4)
    expect(report.freeCall).toBe(0)
    // Antes de deduplicar serían 19 + 4 + 4 + 1 = 28.
    expect(report.primary).toBe(23)
    expect(report.ignoredAliases).toEqual([
      { event: CONTACT_FORM_ALIAS, count: 4 },
      { event: FREE_CALL_ALIAS, count: 1 },
    ])
    expect(report.notes.join(' ')).toContain('duplicaría')
  })

  it('usa los alias del dataLayer solo si el evento observado no tiene filas', () => {
    const rows: ConversionRow[] = [
      { event_name: CONTACT_FORM_ALIAS, event_count: 3 },
      { event_name: FREE_CALL_ALIAS, event_count: 1 },
    ]
    const report = countConversions(rows)

    expect(report.contactForm).toBe(3)
    expect(report.freeCall).toBe(1)
    expect(report.formRequests).toBe(4)
    expect(report.ignoredAliases).toEqual([])
    expect(report.buckets.find((bucket) => bucket.key === 'contact_form')?.source).toBe('alias')
  })

  it('separa la llamada gratuita cuando GA4 expone form_name', () => {
    const rows: ConversionRow[] = [
      { event_name: FORM_EVENT, event_count: 2, [FORM_NAME_PARAM]: CONTACT_FORM_ALIAS },
      { event_name: FORM_EVENT, event_count: 1, [FORM_NAME_PARAM]: FREE_CALL_ALIAS },
      { event_name: FORM_EVENT, event_count: 1 },
    ] as ConversionRow[]
    const report = countConversions(rows)

    expect(report.formRequests).toBe(4)
    expect(report.contactForm).toBe(2)
    expect(report.freeCall).toBe(1)
    expect(report.unattributedForms).toBe(1)
    expect(report.notes.join(' ')).toContain(FORM_NAME_PARAM)
  })

  it('dos form_submit idénticos salvo form_name cuentan como dos conversiones separadas', () => {
    // Mismo evento, misma página, mismo canal: lo único que cambia es el
    // formulario. Antes de v2.2 las dos filas colisionaban en la clave primaria.
    const rows: ConversionRow[] = [
      { event_name: FORM_EVENT, event_count: 2, [FORM_NAME_PARAM]: CONTACT_FORM_ALIAS },
      { event_name: FORM_EVENT, event_count: 2, [FORM_NAME_PARAM]: FREE_CALL_ALIAS },
    ]
    const report = countConversions(rows)

    expect(report.contactForm).toBe(2)
    expect(report.freeCall).toBe(2)
    expect(report.unattributedForms).toBe(0)
    // Cuatro envíos reales, no dos ni ocho.
    expect(report.formRequests).toBe(4)
    expect(report.primary).toBe(4)
  })

  it('el histórico NULL se queda en unattributedForms, no en contacto', () => {
    const rows: ConversionRow[] = [
      { event_name: FORM_EVENT, event_count: 4, form_name: null },
      { event_name: FORM_EVENT, event_count: 1, form_name: '(not set)' },
    ]
    const report = countConversions(rows)

    expect(report.contactForm).toBe(0)
    expect(report.freeCall).toBe(0)
    expect(report.unattributedForms).toBe(5)
    expect(report.formRequests).toBe(5)
  })

  it('mantiene el invariante: cada envío entra en un solo grupo', () => {
    const scenarios: ConversionRow[][] = [
      GA4_NOV_DIC,
      [{ event_name: FORM_EVENT, event_count: 7 }],
      [{ event_name: FORM_EVENT, event_count: 2, form_name: CONTACT_FORM_ALIAS }],
      [{ event_name: FORM_EVENT, event_count: 2, form_name: FREE_CALL_ALIAS }],
      [{ event_name: CONTACT_FORM_ALIAS, event_count: 5 }, { event_name: FREE_CALL_ALIAS, event_count: 2 }],
      [],
    ]
    for (const rows of scenarios) {
      const report = countConversions(rows)
      expect(report.contactForm + report.freeCall + report.unattributedForms).toBe(report.formRequests)
      expect(report.primary).toBe(report.whatsapp + report.formRequests)
    }
  })

  it('no inventa envíos cuando no hay datos', () => {
    const report = countConversions([])
    expect(report).toMatchObject({ whatsapp: 0, contactForm: 0, freeCall: 0, formRequests: 0, primary: 0 })
    expect(report.buckets.every((bucket) => bucket.value === 0)).toBe(true)
  })

  it('un form_name desconocido no rompe el recuento', () => {
    const rows = [
      { event_name: FORM_EVENT, event_count: 3, form_name: 'formulario_antiguo' },
    ] as ConversionRow[]
    const report = countConversions(rows)
    expect(report.formRequests).toBe(3)
    // Un nombre que no es ninguno de los dos formularios no se adivina.
    expect(report.contactForm).toBe(0)
    expect(report.unattributedForms).toBe(3)
  })
})

describe('conversiones · los «18 formularios» del informe histórico', () => {
  it('son clic + apertura + intento, no envíos correctos', () => {
    const historico: ConversionRow[] = [
      { event_name: 'click_contact_form', event_count: 10 },
      { event_name: 'open_free_call_form', event_count: 7 },
      { event_name: 'free_call_form_submit_attempt', event_count: 1 },
      { event_name: FORM_EVENT, event_count: 4 },
    ]
    const proxy = legacyFormProxy(historico)
    expect(proxy).toMatchObject({ clicks: 10, opens: 7, attempts: 1, total: 18 })

    // El recuento conciliado solo acepta el envío correcto.
    const report = countConversions(historico)
    expect(report.formRequests).toBe(4)
    expect(report.primary).toBe(4)
  })
})
