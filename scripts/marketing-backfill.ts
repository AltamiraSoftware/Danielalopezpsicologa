/**
 * CLI de importación: `npm run marketing:backfill -- --source=ga4 --from=... --to=...`
 *
 * Carga los ficheros de entorno locales (incluido `env.local`, sin punto),
 * resuelve el origen, lee las APIs y sincroniza por dataset/día. Con `--dry-run`
 * lee y valida sin escribir nada en Supabase.
 *
 * Códigos de salida: 0 = todo correcto, 1 = algún dataset falló, 2 = uso incorrecto.
 */

import { formatUsage, parseBackfillArgs, runBackfill, type BackfillSummary } from '../lib/marketing/backfill'
import { DEFAULT_ENV_FILES, loadEnvFiles } from '../lib/marketing/env-file'
import { asMarketingError } from '../lib/marketing/errors'
import { describeMarketingEnv } from '../lib/marketing/env'
import { createLogger } from '../lib/marketing/logger'
import { capabilitiesFor, createRuntime, type SourceSelection } from '../lib/marketing/runtime'

const SOURCES: readonly SourceSelection[] = ['ga4', 'google_ads', 'all']

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length)
}

function printSummary(summary: BackfillSummary): void {
  const lines: string[] = ['']
  lines.push(`${pad('DATASET', 20)}${pad('DÍA', 12)}${pad('ESTADO', 14)}${pad('FILAS', 8)}DETALLE`)
  for (const result of summary.results) {
    lines.push(
      `${pad(result.dataset, 20)}${pad(result.day, 12)}${pad(result.status, 14)}${pad(String(result.rows), 8)}${
        result.errorCode ? `${result.errorCode}${result.message ? `: ${result.message.slice(0, 80)}` : ''}` : ''
      }`,
    )
  }
  lines.push('')
  lines.push(
    `Resumen: ${summary.days} día(s) × ${summary.datasets.length} dataset(s) = ${summary.results.length} tarea(s) · ` +
      `éxito ${summary.byStatus.success} · omitidos ${summary.byStatus.skipped} · simulación ${summary.byStatus['dry-run']} · ` +
      `vacíos ${summary.byStatus['review-empty']} · obsoletos ${summary.byStatus.stale} · parciales ${summary.byStatus.partial} · ` +
      `errores ${summary.byStatus.error} · filas ${summary.rows}`,
  )
  if (summary.dryRun) lines.push('Modo simulación: no se escribió nada en la base de datos.')
  if (summary.failures.length > 0) {
    lines.push(`Atención: ${summary.failures.length} tarea(s) no se publicaron.`)
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

function printPendingVariables(): void {
  const missing = describeMarketingEnv(process.env).filter((entry) => entry.required && !entry.present)
  if (missing.length === 0) return
  process.stderr.write(
    `Variables de entorno pendientes: ${missing.map((entry) => `${entry.variable} [${entry.capability.join(', ')}]`).join(', ')}\n`,
  )
  process.stderr.write(`Se leen de: ${DEFAULT_ENV_FILES.join(', ')}\n`)
}

async function main(): Promise<number> {
  let args
  try {
    args = parseBackfillArgs(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`${asMarketingError(error).message}\n\n${formatUsage()}\n`)
    return 2
  }

  if (args.help) {
    process.stdout.write(`${formatUsage()}\n`)
    return 0
  }

  if (!SOURCES.includes(args.source as SourceSelection)) {
    process.stderr.write(`--source debe ser uno de: ${SOURCES.join(', ')}\n\n${formatUsage()}\n`)
    return 2
  }

  const loaded = loadEnvFiles({ cwd: process.cwd() })
  const logger = createLogger({ verbose: args.verbose })
  logger.info('entorno local cargado', {
    files: loaded.map((file) => file.file).join(',') || 'ninguno',
    variables: loaded.reduce((total, file) => total + file.keys.length, 0),
  })

  try {
    const runtime = await createRuntime({
      source: args.source as SourceSelection,
      dryRun: args.dryRun,
      timeZone: args.timeZone ?? undefined,
      logger,
    })
    logger.info('capacidades verificadas', {
      necesita: capabilitiesFor(args.source as SourceSelection, args.dryRun).join(','),
      cuentaGa4: runtime.env.ga4PropertyId ?? null,
      cuentaAds: runtime.env.adsCustomerId ?? null,
      zona: runtime.timeZone,
    })

    const summary = await runBackfill({ runtime, args, logger })
    printSummary(summary)
    return summary.ok ? 0 : 1
  } catch (error) {
    const failure = asMarketingError(error)
    process.stderr.write(`\nError (${failure.code}): ${failure.message}\n`)
    if (failure.code === 'CONFIG_MISSING' || failure.code === 'CONFIG_INVALID') {
      printPendingVariables()
    }
    return 1
  }
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error: unknown) => {
    process.stderr.write(`Error inesperado: ${asMarketingError(error).message}\n`)
    process.exitCode = 1
  })
