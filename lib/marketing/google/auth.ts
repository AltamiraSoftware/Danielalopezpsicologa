/**
 * Autenticación con las APIs de Google.
 *
 * Cuenta de servicio (JWT firmado) con permisos de solo lectura:
 * `analytics.readonly` para GA4 Data API y `adwords` para Google Ads API.
 * El token se cachea en memoria; nunca se registra ni se devuelve al llamante
 * salvo en la cabecera `Authorization` de la petición HTTP.
 */

import { JWT } from 'google-auth-library'

import { MarketingError } from '../errors'

export const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly'
export const ADS_SCOPE = 'https://www.googleapis.com/auth/adwords'

export type TokenProvider = {
  getAccessToken: () => Promise<string>
  scopes: readonly string[]
}

export function createServiceAccountTokens(input: {
  clientEmail: string
  privateKey: string
  scopes: readonly string[]
}): TokenProvider {
  if (!input.clientEmail.includes('@')) {
    throw new MarketingError('CONFIG_INVALID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL no es válido')
  }
  if (!input.privateKey.includes('PRIVATE KEY')) {
    throw new MarketingError('CONFIG_INVALID', 'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY no es un PEM válido')
  }

  const client = new JWT({
    email: input.clientEmail,
    key: input.privateKey,
    scopes: Array.from(input.scopes),
  })

  return {
    scopes: input.scopes,
    async getAccessToken() {
      const { token } = await client.getAccessToken()
      if (!token) throw new MarketingError('API_ERROR', 'Google no devolvió token de acceso', { retryable: true })
      return token
    },
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

/** `fetch` con el token de acceso inyectado (una llamada por petición). */
export function authorizedFetch(tokens: TokenProvider, fetchImpl: FetchLike = fetch): FetchLike {
  return async (url, init = {}) => {
    const token = await tokens.getAccessToken()
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    return fetchImpl(url, { ...init, headers })
  }
}
