/**
 * Informe de conversiones de solo lectura: `npm run marketing:report -- [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--json]`
 *
 * Lee las vistas `mkt_v_*` (ya filtradas por `is_current` y `status='success'`)
 * y resume tráfico, conversiones e inversión del periodo. No escribe nada y no
 * construye interfaz: es la base del dashboard 1.6.15.
 */

import { DEFAULT_ENV_FILES, loadEnvFiles } from '../lib/marketing/env-file'
import { getMarketingEnv } from '../lib/marketing/env'
import { createMarketingClient } from '../lib/marketing/supabase'
import { addDays, assertIsoDate, todayIn } from '../lib/marketing/dates'
import { asMarketingError } from '../lib/marketing/errors'
import { createSupabaseReportReader, readPeriodReport, type PeriodReport } from '../lib/marketing/report'

function argOf(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`
  return argv.find((item) => item.startsWith(prefix))?.slice(prefix.length)
}

function percent(value: number | null): string {
  return value == null ? '—' : `${(value * 100).toFixed(2)} %`
}

function money(value: number, currency: string | null): string {
  return `${value.toFixed(2)} ${currency ?? 'EUR'}`
}

function printReport(report: PeriodReport): void {
  process.stdout.write(`Periodo ${report.from} → ${report.to}\n`)
  process.stdout.write(
    `\nTráfico\n  sesiones ........ ${report.traffic.sessions}\n  usuarios activos  ${report.traffic.activeUsers}\n  páginas vistas .. ${report.traffic.views}\n`,
  )
  process.stdout.write(
    [
      '\nConversiones',
      `  whatsapp ............ ${report.conversions.whatsapp}`,
      `  formulario contacto . ${report.conversions.contactForm}`,
      `  llamada gratuita .... ${report.conversions.freeCall}`,
      `  sin form_name ....... ${report.conversions.unattributedForms}`,
      `  envíos (total) ...... ${report.conversions.formRequests}`,
      `  PRINCIPALES ......... ${report.conversions.primaryConversions} (whatsapp + envíos)`,
      '',
    ].join('\n'),
  )
  process.stdout.write(
    [
      'Inversión',
      `  impresiones .... ${report.ads.impressions}`,
      `  clics .......... ${report.ads.clicks}`,
      `  coste .......... ${money(report.ads.costEUR, report.ads.currency)}`,
      '',
    ].join('\n'),
  )
  process.stdout.write(
    [
      'Tasas',
      `  whatsapp / sesión ....... ${percent(report.derived.whatsappRate)}`,
      `  envíos / sesión ......... ${percent(report.derived.formRate)}`,
      `  principales / sesión .... ${percent(report.derived.primaryConversionRate)}`,
      `  coste / principal ....... ${
        report.derived.costPerPrimaryConversion == null
          ? '— (sin inversión o sin conversiones)'
          : money(report.derived.costPerPrimaryConversion, report.currency)
      }`,
      '',
    ].join('\n'),
  )
  for (const note of report.notes) process.stdout.write(`nota: ${note}\n`)
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  if (argv.includes('--help')) {
    process.stdout.write(
      [
        'Uso: npm run marketing:report -- [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--json]',
        '',
        '  Sin fechas: últimos 28 días cerrados (hora de Madrid).',
        '  --json: imprime el objeto completo, sin formato.',
        '',
      ].join('\n'),
    )
    return 0
  }

  loadEnvFiles({ cwd: process.cwd(), files: DEFAULT_ENV_FILES })
  const to = assertIsoDate(argOf(argv, 'to') ?? todayIn(), 'to')
  const from = assertIsoDate(argOf(argv, 'from') ?? addDays(to, -27), 'from')
  if (from > to) throw new Error(`rango inválido: from (${from}) es posterior a to (${to})`)

  const client = createMarketingClient({ env: getMarketingEnv({ need: ['supabase'] }) })
  const report = await readPeriodReport(createSupabaseReportReader(client), { from, to })

  if (argv.includes('--json')) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  else printReport(report)
  return 0
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error: unknown) => {
    process.stderr.write(`Error: ${asMarketingError(error).message}\n`)
    process.exitCode = 1
  })
