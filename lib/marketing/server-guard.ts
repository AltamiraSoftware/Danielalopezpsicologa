/**
 * Guarda de servidor.
 *
 * No se usa el paquete `server-only` en los módulos compartidos con la CLI
 * porque ese paquete lanza al importarse en cualquier runtime que no sea
 * `react-server` (es decir, también en Node/tsx), y necesitamos la MISMA
 * factoría en Next y en `npm run marketing:backfill`.
 *
 * Esta guarda cubre lo importante: que un bundle de navegador que importe
 * estos módulos falle en cuanto se ejecute. El endpoint de cron (código
 * exclusivo de Next) sí importa `server-only` para la protección de empaquetado.
 */

export function assertServerOnly(moduleName: string): void {
  const globalScope = globalThis as { window?: unknown; document?: unknown }
  if (typeof globalScope.window !== 'undefined' || typeof globalScope.document !== 'undefined') {
    throw new Error(
      `${moduleName} es exclusivo de servidor: no puede importarse en código de cliente.`,
    )
  }
}
