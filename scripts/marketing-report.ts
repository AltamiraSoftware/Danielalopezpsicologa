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
    [
      '',
      'Tráfico',
      `  sesiones ............... ${report.traffic.sessions}`,
      `  usuarios activos ....... ${report.traffic.activeUsers}`,
      `  usuarios nuevos ........ ${report.traffic.newUsers}`,
      `  sesiones con interacción ${report.traffic.engagedSessions}`,
      `  páginas vistas ......... ${report.traffic.views}`,
      '',
    ].join('\n'),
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
      `  interacción / sesión .... ${percent(report.rates.engagementRate)}`,
      `  whatsapp / sesión ....... ${percent(report.rates.whatsappRate)}`,
      `  envíos / sesión ......... ${percent(report.rates.formRate)}`,
      `  principales / sesión .... ${percent(report.rates.primaryConversionRate)}`,
      `  coste / principal ....... ${
        report.rates.costPerPrimaryConversion == null
          ? '— (sin inversión o sin conversiones)'
          : money(report.rates.costPerPrimaryConversion, report.currency)
      }`,
      '',
    ].join('\n'),
  )
  for (const [title, rows] of [
    ['Canales', report.breakdowns.channel],
    ['Landings', report.breakdowns.landing],
    ['Campañas', report.breakdowns.campaign],
  ] as const) {
    if (rows.length === 0) continue
    process.stdout.write(
      [`\n${title}`, ...rows.map((row) => `  ${row.label ?? row.key} · ${row.sessions} sesiones`)].join('\n') + '\n',
    )
  }
  if (report.breakdowns.event.length > 0) {
    process.stdout.write(
      [
        '\nEventos',
        ...report.breakdowns.event.map(
          (row) => `  ${row.eventName}${row.formName === '(not set)' ? '' : ` [${row.formName}]`} · ${row.count}`,
        ),
      ].join('\n') + '\n',
    )
  }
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
