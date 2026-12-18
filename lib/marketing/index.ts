/**
 * Punto de entrada de la capa de marketing (importaciones relativas al proyecto).
 *
 * Solo lógica de servidor: tipos del contrato, entorno, sincronización y
 * clientes de Google. El diagnóstico (`doctor.ts`) y la CLI se importan aparte
 * porque dependen de `node:fs`.
 */

export * from './types.generated'
export * from './datasets'
export * from './dates'
export * from './db'
export * from './env'
export * from './env-file'
export * from './errors'
export * from './logger'
export * from './normalize'
export * from './retry'
export * from './runs'
export * from './runtime'
export * from './supabase'
export * from './sync'
export * from './validate'
export * from './terms'
export * from './backfill'
export * from './google/auth'
export * from './google/ga4'
export * from './google/ads'
