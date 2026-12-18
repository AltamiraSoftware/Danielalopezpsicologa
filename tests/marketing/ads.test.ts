// @vitest-environment node
/**
 * Cliente Google Ads contra un `fetch` guionizado: GAQL paginado, divisa y zona
 * de la cuenta, errores limpios y clasificación de términos sin guardar el
 * término literal.
 */

import { describe, expect, it } from 'vitest'

import type { FetchLike } from '../../lib/marketing/google/auth'
import {
  ADS_QUERIES,
  ADS_API_VERSION,
  TERM_CATEGORIES,
  adsActionsQuery,
  aggregateTerms,
  createAdsClient,
  type AdsClient,
} from '../../lib/marketing/google/ads'
import { asMarketingError } from '../../lib/marketing/errors'

type Call = { url: string; body: any; headers: Record<string, string> }

function scripted(respond: (call: Call, index: number) => { status?: number; body: unknown }) {
  const calls: Call[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    const call: Call = {
      url,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      headers: (init?.headers ?? {}) as Record<string, string>,
    }
    calls.push(call)
    const { status = 200, body } = respond(call, calls.length - 1)
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return { fetchImpl, calls }
}

const FAST_RETRY = { attempts: 2, baseDelayMs: 1, jitterRatio: 0, sleep: async () => {} }

function client(fetchImpl: FetchLike, over: Record<string, unknown> = {}): AdsClient {
  return createAdsClient({
    customerId: '3691052546',
    fetch: fetchImpl,
    retry: FAST_RETRY,
    ...over,
  })
}

const campaignRow = (id: string) => ({
  campaign: { id, name: `campaña ${id}`, status: 'ENABLED', advertisingChannelType: 'SEARCH' },
  metrics: { impressions: '100', clicks: '10', costMicros: '5000000', conversions: '2.5', conversionsValue: '120.75' },
})

describe('Google Ads: cliente', () => {
  it('pagina con pageToken y no repite la primera página', async () => {
    const { fetchImpl, calls } = scripted((_, index) =>
      index === 0 ? { body: { results: [campaignRow('1')], nextPageToken: 'tok' } } : { body: { results: [campaignRow('2')] } },
    )
    const rows = await client(fetchImpl).search(ADS_QUERIES.ads_campaigns('2026-05-01'))

    expect(rows).toHaveLength(2)
    expect(calls).toHaveLength(2)
    expect(calls[0].body.pageToken).toBeUndefined()
    expect(calls[1].body.pageToken).toBe('tok')
    expect(calls[0].url).toBe(
      `https://googleads.googleapis.com/${ADS_API_VERSION}/customers/3691052546/googleAds:search`,
    )
    expect(calls[0].headers['developer-token']).toBeUndefined()
    expect(calls[0].body.pageSize).toBeUndefined()
    expect(calls[0].headers['login-customer-id']).toBeUndefined()
  })

  it('envía la cuenta gestora sin guiones cuando se configura', async () => {
    const { fetchImpl, calls } = scripted(() => ({ body: { results: [] } }))
    await client(fetchImpl, { loginCustomerId: '123-456-7890' }).search('SELECT campaign.id FROM campaign')
    expect(calls[0].headers['login-customer-id']).toBe('1234567890')
  })

  it('lee divisa y zona horaria de la cuenta una sola vez', async () => {
    const { fetchImpl, calls } = scripted(() => ({
      body: { results: [{ customer: { currencyCode: 'eur', timeZone: 'Europe/Madrid' } }] },
    }))
    const ads = client(fetchImpl)
    expect(await ads.customer()).toEqual({ currency: 'EUR', timeZone: 'Europe/Madrid' })
    await ads.customer()
    expect(calls).toHaveLength(1)
    expect(calls[0].body.query).toContain('customer.currency_code')
  })

  it('exige una divisa ISO-4217 en la cuenta', async () => {
    const { fetchImpl } = scripted(() => ({ body: { results: [{ customer: {} }] } }))
    await expect(client(fetchImpl).customer()).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' })
  })

  it('valida el identificador de cliente y no envía token de desarrollador', async () => {
    expect(() => createAdsClient({ customerId: 'abc', fetch: fetch as FetchLike })).toThrow(/GOOGLE_ADS_CUSTOMER_ID/)
    expect(client(async () => new Response('{}')).customerId).toBe('3691052546')

    // El token de desarrollador quedó obsoleto: ni se acepta como opción ni se
    // manda en la cabecera, aunque la variable siga puesta en el entorno.
    const { fetchImpl, calls } = scripted(() => ({ body: { results: [campaignRow('1')] } }))
    await client(fetchImpl).search('SELECT campaign.id FROM campaign')
    expect(Object.keys(calls[0].headers).map((name) => name.toLowerCase())).not.toContain('developer-token')
  })

  it('no envía pageSize: la API usa un tamaño fijo de 10.000', async () => {
    const { fetchImpl, calls } = scripted(() => ({ body: { results: [] } }))
    await client(fetchImpl).search('SELECT campaign.id FROM campaign')
    expect(calls[0].body).not.toHaveProperty('pageSize')
    expect(calls[0].body.pageToken).toBeUndefined()
  })

  it('reintenta un 429 y no reintenta un 403', async () => {
    const limited = scripted((_, index) =>
      index === 0 ? { status: 429, body: { error: { message: 'too many requests' } } } : { body: { results: [campaignRow('1')] } },
    )
    expect(await client(limited.fetchImpl).search('SELECT campaign.id FROM campaign')).toHaveLength(1)
    expect(limited.calls).toHaveLength(2)

    const forbidden = scripted(() => ({ status: 403, body: { error: { message: 'permission denied' } } }))
    const error = await client(forbidden.fetchImpl, { retry: { attempts: 1, sleep: async () => {} } })
      .search('SELECT campaign.id FROM campaign')
      .then(() => null, (reason) => asMarketingError(reason))
    expect(error?.code).toBe('API_ERROR')
    expect(error?.retryable).toBe(false)
    expect(error?.message).toContain('permission denied')
    expect(forbidden.calls).toHaveLength(1)
  })

  it('expone el detalle de error de Google sin volcar la consulta', async () => {
    const { fetchImpl } = scripted(() => ({
      status: 400,
      body: {
        error: {
          code: 400,
          message: 'Request contains an invalid argument.',
          details: [{ errors: [{ message: 'Unrecognized field: foo.bar' }] }],
        },
      },
    }))
    const error = await client(fetchImpl).search('SELECT foo.bar FROM campaign').then(
      () => null,
      (reason) => asMarketingError(reason),
    )
    expect(error?.message).toContain('Unrecognized field: foo.bar')
    expect(error?.message).not.toContain('SELECT')
  })
})

describe('Google Ads: consultas GAQL', () => {
  it('todas filtran por el día pedido', () => {
    for (const build of Object.values(ADS_QUERIES)) {
      const query = build('2026-05-01')
      expect(query).toContain("segments.date = '2026-05-01'")
      expect(query).toContain('FROM')
    }
  })

  it('ads_actions no pide coste ni clics', () => {
    const query = adsActionsQuery('2026-05-01')
    expect(query).not.toContain('cost_micros')
    expect(query).not.toContain('metrics.clicks')
    expect(query).toContain('metrics.conversions_value')
    expect(query).toContain('segments.conversion_action')
  })

  it('los términos se piden desde search_term_view', () => {
    expect(ADS_QUERIES.ads_terms('2026-05-01')).toContain('search_term_view')
  })
})

describe('Google Ads: términos de búsqueda', () => {
  const termRow = (term: string, campaignId: string, adGroupId: string, metrics: Record<string, string> = {}) => ({
    campaign: { id: campaignId },
    adGroup: { id: adGroupId },
    searchTermView: { searchTerm: term },
    metrics: { impressions: '10', clicks: '1', costMicros: '1000000', conversions: '0.5', allConversions: '1', ...metrics },
  })

  it('agrupa por (campaña, grupo, categoría) y descarta el término literal', () => {
    const rows = aggregateTerms([
      termRow('daniela lopez psicologa', '1', '10'),
      termRow('psicologa chamberi', '1', '10'),
      termRow('que es la ansiedad', '1', '10'),
      termRow('precio consulta psicologia', '1', '10'),
      termRow('zzz', '1', '10'),
      termRow('daniela lopez madrid', '1', '10'),
    ])

    const categories = rows.map((row) => row.term_category).sort()
    expect(categories).toEqual(['brand', 'commercial', 'informational', 'local', 'other'])
    expect(rows).toHaveLength(5)

    const brand = rows.find((row) => row.term_category === 'brand')
    expect(Number(brand?.impressions)).toBe(20)
    expect(Number(brand?.clicks)).toBe(2)

    const serialized = JSON.stringify(rows)
    for (const term of ['daniela lopez', 'chamberi', 'ansiedad', 'precio', 'zzz']) {
      expect(serialized).not.toContain(term)
    }
    for (const row of rows) {
      expect(TERM_CATEGORIES).toContain(row.term_category)
      expect(row.campaign_id).toBe('1')
      expect(row.ad_group_id).toBe('10')
    }
  })

  it('separa las categorías por campaña y grupo', () => {
    const rows = aggregateTerms([
      termRow('daniela lopez', '1', '10'),
      termRow('daniela lopez', '2', '20'),
    ])
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => `${row.campaign_id}/${row.ad_group_id}`).sort()).toEqual(['1/10', '2/20'])
  })

  it('un término vacío cae en "other"', () => {
    const rows = aggregateTerms([termRow('', '1', '10')])
    expect(rows[0].term_category).toBe('other')
  })
})
