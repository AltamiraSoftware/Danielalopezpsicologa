/**
 * CLI de diagnóstico: `npm run marketing:doctor [-- --live] [--source=ga4]`
 *
 * Sin `--live` solo comprueba el entorno y la integridad del contrato SQL.
 * Con `--live` llama a GA4, Google Ads y Supabase en modo lectura. Nunca escribe.
 */

import { DEFAULT_ENV_FILES } from '../lib/marketing/env-file'
import { asMarketingError } from '../lib/marketing/errors'
import { runDoctor } from '../lib/marketing/doctor'
import type { SourceSelection } from '../lib/marketing/runtime'

const SOURCES: readonly SourceSelection[] = ['ga4', 'google_ads', 'all']

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  const live = argv.includes('--live')
  const sourceArg = argv.find((item) => item.startsWith('--source='))?.slice('--source='.length) ?? 'all'
  if (!SOURCES.includes(sourceArg as SourceSelection)) {
    process.stderr.write(`--source debe ser uno de: ${SOURCES.join(', ')}\n`)
    return 2
  }
  if (argv.includes('--help')) {
    process.stdout.write(
      [
        'Uso: npm run marketing:doctor -- [--live] [--source=ga4|google_ads|all]',
        '',
        '  --live   añade llamadas de solo lectura a GA4, Google Ads y Supabase',
        '',
        `Ficheros de entorno: ${DEFAULT_ENV_FILES.join(', ')}`,
        '',
      ].join('\n'),
    )
    return 0
  }

  const report = await runDoctor({ live, source: sourceArg as SourceSelection })
  for (const check of report.checks) {
    const mark = check.ok === true ? 'OK  ' : check.ok === false ? 'FALLA' : 'OMITE'
    process.stdout.write(`${mark} ${check.name}: ${check.detail}\n`)
  }
  process.stdout.write(report.ok ? '\nDiagnóstico correcto.\n' : '\nHay comprobaciones que fallan.\n')
  return report.ok ? 0 : 1
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error: unknown) => {
    process.stderr.write(`Error inesperado: ${asMarketingError(error).message}\n`)
    process.exitCode = 1
  })
