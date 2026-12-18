/**
 * Cliente Supabase de administración (escritura exclusiva del servidor).
 *
 * - Sin sesión persistente, sin refresco de token y sin detección de sesión en
 *   la URL: no hay cookies ni almacenamiento, no hay usuario que autenticar.
 * - La clave es la de servicio (`service_role`), que es la única con permisos
 *   sobre el esquema `mkt_*` según el contrato SQL.
 * - Guarda de servidor: si esto acaba en un bundle de navegador, falla.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { getMarketingEnv, type MarketingEnv } from './env'
import { assertServerOnly } from './server-guard'
import type { Database } from './types.generated'

assertServerOnly('lib/marketing/supabase.ts')

export type MarketingClient = SupabaseClient<Database>

export function createMarketingClient(options: { env?: MarketingEnv; source?: Record<string, string | undefined> } = {}): MarketingClient {
  const env = options.env ?? getMarketingEnv({ need: ['supabase'], source: options.source })
  if (!env.supabaseUrl || !env.supabaseSecretKey) {
    // Defensa en profundidad: `getMarketingEnv` ya lo habría rechazado.
    throw new Error('faltan credenciales de Supabase')
  }

  return createClient<Database>(env.supabaseUrl, env.supabaseSecretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    db: { schema: 'public' },
    global: { headers: { 'x-application-name': 'daniela-marketing' } },
  })
}
