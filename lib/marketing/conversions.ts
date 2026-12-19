/**
 * Taxonomía de conversiones y reglas de deduplicación.
 *
 * El mismo hecho de negocio puede llegar con **tres nombres distintos**:
 *
 * 1. El `dataLayer` del frontend empuja `lead_form_success` o
 *    `free_call_form_success` al recibir un HTTP 2xx del formulario.
 * 2. GTM escucha esos dos eventos y envía a GA4 **un único** evento llamado
 *    `form_submit`, con `form_name = {{Event}}` (ver `docs/gtm-form-submit.md`).
 * 3. El importador lee de la API de GA4, así que el nombre que ve es
 *    `form_submit`, nunca los del `dataLayer`.
 *
 * Por eso sumar «todos los eventos de formulario que aparezcan» cuenta dos
 * veces la misma conversión en cuanto GTM cambie de criterio (o si se importan
 * a la vez el nombre del `dataLayer` y el de GA4). Estas funciones son la única
 * fuente de verdad para el recuento:
 *
 * - `form_submit` es el nombre **observado**; los del `dataLayer` son **alias**
 *   que solo se usan como respaldo cuando el observado no tiene filas.
 * - Cada envío se cuenta **una sola vez**, incluso cuando no se puede saber si
 *   era el formulario de contacto o el de la llamada gratuita.
 * - `click_whatsapp` es un clic real y se mantiene aparte; `click_contact_form`,
 *   `open_free_call_form` y los `*_attempt` NO son conversiones: son pasos del
 *   embudo (el informe histórico los sumó y de ahí salieron «18 formularios»).
 */

/** Clic real en WhatsApp: conversión principal, siempre separada. */
export const WHATSAPP_EVENT = 'click_whatsapp'

/** Nombre del evento **en GA4** para cualquier envío de formulario correcto. */
export const FORM_EVENT = 'form_submit'

/** Nombre del evento en el `dataLayer` para el formulario de contacto. */
export const CONTACT_FORM_ALIAS = 'lead_form_success'

/** Nombre del evento en el `dataLayer` para el formulario de llamada gratuita. */
export const FREE_CALL_ALIAS = 'free_call_form_success'

/** Parámetro de evento con el que GTM distingue los dos formularios. */
export const FORM_NAME_PARAM = 'form_name'

/**
 * Pasos del embudo que el informe histórico sumó como «formularios».
 * Se conservan aquí para poder explicar (y no repetir) aquel 18.
 */
export const LEGACY_FORM_PROXY_EVENTS = [
  'click_contact_form',
  'open_free_call_form',
  'free_call_form_submit_attempt',
] as const

export type ConversionKey = 'whatsapp' | 'contact_form' | 'free_call' | 'unattributed'

export type ConversionRow = {
  event_name: string
  event_count: number | string
  /** Solo viene informado si GA4 expone la dimensión `customEvent:form_name`. */
  form_name?: string | null
}

export type ConversionSource = 'observed' | 'alias' | 'none'

export type ConversionBucket = {
  key: ConversionKey
  label: string
  /** Un clic no es lo mismo que un envío: no se mezclan en el mismo total. */
  kind: 'click' | 'submission'
  value: number
  source: ConversionSource
  note?: string
}

export type ConversionReport = {
  whatsapp: number
  contactForm: number
  freeCall: number
  /** Todos los envíos de formulario, atribuidos o no. */
  formRequests: number
  /** Envíos de formulario **sin** `form_name`: no se reasignan a contacto. */
  unattributedForms: number
  /** Conversiones principales del objetivo «solicitudes de sesión». */
  primary: number
  buckets: ConversionBucket[]
  /** Alias vistos y descartados para no sumar dos veces la misma conversión. */
  ignoredAliases: Array<{ event: string; count: number }>
  notes: string[]
}

function toCount(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/** Suma `event_count` por `event_name`. */
export function countByEvent(rows: readonly ConversionRow[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const row of rows) {
    const name = String(row.event_name ?? '').trim()
    if (name === '') continue
    totals.set(name, (totals.get(name) ?? 0) + toCount(row.event_count))
  }
  return totals
}

/**
 * Recuento conciliado de conversiones.
 *
 * Invariantes garantizadas (`tests/marketing/conversions.test.ts`):
 *   `contactForm + freeCall + unattributedForms === formRequests`
 *   `primary === whatsapp + formRequests`
 * es decir, cada envío de formulario entra exactamente en un grupo y nunca se
 * atribuye a un formulario que no consta en `form_name`.
 */
export function countConversions(rows: readonly ConversionRow[]): ConversionReport {
  const byEvent = countByEvent(rows)
  const notes: string[] = []

  const whatsapp = byEvent.get(WHATSAPP_EVENT) ?? 0

  const formRows = rows.filter((row) => String(row.event_name ?? '').trim() === FORM_EVENT)
  const formTotal = byEvent.get(FORM_EVENT) ?? 0

  let contactForm = 0
  let freeCall = 0
  let formRequests = 0
  let unattributedForms = 0
  let source: ConversionSource = 'none'

  if (formTotal > 0) {
    // Camino normal: se usa el nombre observado en GA4 y se reparte por `form_name`.
    source = 'observed'
    let attributedFree = 0
    let attributedContact = 0
    for (const row of formRows) {
      const formName = row.form_name == null ? '' : String(row.form_name).trim()
      const count = toCount(row.event_count)
      if (formName === FREE_CALL_ALIAS) attributedFree += count
      else if (formName === CONTACT_FORM_ALIAS) attributedContact += count
    }
    freeCall = attributedFree
    unattributedForms = Math.max(0, formTotal - attributedFree - attributedContact)
    // Sin `form_name` no se puede saber qué formulario era. Se deja en
    // `unattributedForms`: pasarlo a `contactForm` sería inventar atribución y
    // reescribir el histórico, que es justo lo que no se debe hacer.
    contactForm = attributedContact
    formRequests = formTotal
    if (unattributedForms > 0) {
      notes.push(
        `${unattributedForms} envío(s) sin \`${FORM_NAME_PARAM}\`: se mantienen en ` +
          '`unattributedForms` (histórico de GA4 anterior a la dimensión) y no se reasignan ' +
          'al formulario de contacto. Cuentan en `formRequests`; la llamada gratuita no se ' +
          'puede separar hasta que GA4 exponga `customEvent:form_name`.',
      )
    }
  } else {
    // Respaldo: GTM no ha renombrado (o aún no hay datos del nombre observado).
    const contactAlias = byEvent.get(CONTACT_FORM_ALIAS) ?? 0
    const freeAlias = byEvent.get(FREE_CALL_ALIAS) ?? 0
    if (contactAlias + freeAlias > 0) {
      source = 'alias'
      contactForm = contactAlias
      freeCall = freeAlias
      formRequests = contactAlias + freeAlias
      notes.push(
        `sin filas de \`${FORM_EVENT}\`: se usan los alias del dataLayer ` +
          `(\`${CONTACT_FORM_ALIAS}\`, \`${FREE_CALL_ALIAS}\`).`,
      )
    }
  }

  // Alias ignorados: si el nombre observado tiene datos, los alias no se suman.
  const ignoredAliases: Array<{ event: string; count: number }> = []
  if (formTotal > 0) {
    for (const alias of [CONTACT_FORM_ALIAS, FREE_CALL_ALIAS]) {
      const count = byEvent.get(alias) ?? 0
      if (count > 0) ignoredAliases.push({ event: alias, count })
    }
    if (ignoredAliases.length > 0) {
      notes.push(
        `se ignoran ${ignoredAliases.map((entry) => `${entry.event} (${entry.count})`).join(', ')}: ` +
          `ya están contados en \`${FORM_EVENT}\`. Sumarlos duplicaría la conversión.`,
      )
    }
  }

  const buckets: ConversionBucket[] = [
    {
      key: 'whatsapp',
      label: 'Clic en WhatsApp',
      kind: 'click',
      value: whatsapp,
      source: whatsapp > 0 ? 'observed' : 'none',
    },
    {
      key: 'contact_form',
      label: 'Envío del formulario de contacto',
      kind: 'submission',
      value: contactForm,
      source: contactForm > 0 ? source : 'none',
    },
    {
      key: 'free_call',
      label: 'Envío del formulario de llamada gratuita',
      kind: 'submission',
      value: freeCall,
      source: freeCall > 0 ? source : 'none',
      note:
        formTotal > 0 && freeCall === 0
          ? 'incluida en el total de formularios; falta `customEvent:form_name` para separarla'
          : undefined,
    },
  ]
  if (unattributedForms > 0) {
    buckets.push({
      key: 'unattributed',
      label: 'Envíos sin `form_name`',
      kind: 'submission',
      value: unattributedForms,
      source: 'observed',
      note: 'no se reasignan: el histórico de GA4 no permite saber qué formulario era',
    })
  }

  return {
    whatsapp,
    contactForm,
    freeCall,
    formRequests,
    unattributedForms,
    // Nunca se suman dos veces: `formRequests` ya incluye la llamada gratuita.
    primary: whatsapp + formRequests,
    buckets,
    ignoredAliases,
    notes,
  }
}

export type LegacyFormProxy = {
  clicks: number
  opens: number
  attempts: number
  total: number
  note: string
}

/**
 * El «18» del informe histórico: `click_contact_form` (clic en el CTA interno)
 * + `open_free_call_form` (apertura del modal) + `free_call_form_submit_attempt`
 * (intento). Ninguno es un envío correcto, así que no puede compararse con
 * `form_submit`.
 */
export function legacyFormProxy(rows: readonly ConversionRow[]): LegacyFormProxy {
  const byEvent = countByEvent(rows)
  const clicks = byEvent.get('click_contact_form') ?? 0
  const opens = byEvent.get('open_free_call_form') ?? 0
  const attempts = byEvent.get('free_call_form_submit_attempt') ?? 0
  return {
    clicks,
    opens,
    attempts,
    total: clicks + opens + attempts,
    note:
      'Proxy del embudo, no conversión: un clic en el CTA y una apertura de modal no son envíos. ' +
      'La conversión de formulario es `form_submit`.',
  }
}
