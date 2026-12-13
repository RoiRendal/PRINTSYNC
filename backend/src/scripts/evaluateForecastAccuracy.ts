import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildScoredRows } from '../modules/analytics/forecastBaselines.js';
import { evaluateForecast } from '../modules/analytics/forecastEvaluation.js';
import {
  calculateForecastMetrics,
  type ForecastCohort,
  type ForecastMethod,
} from '../modules/analytics/forecastMetrics.js';

const datasetPath = new URL('./data/forecast-evaluation-dataset.json', import.meta.url);
const datasetBytes = readFileSync(datasetPath);
const reportIndex = process.argv.indexOf('--out');
const outputPath = reportIndex >= 0 && process.argv[reportIndex + 1]
  ? resolve(process.argv[reportIndex + 1]!)
  : resolve('forecast-accuracy.json');

const dataset = JSON.parse(datasetBytes.toString('utf8')) as Parameters<typeof evaluateForecast>[0];
const result = evaluateForecast(dataset);
const methods: readonly ForecastMethod[] = ['regression', 'previousPeriod', 'movingAverage'];
const cohorts: readonly ForecastCohort[] = ['allCatalogue', 'activeTrainingDemand'];
const metrics = methods.flatMap((method) => {
  const scored = buildScoredRows(result.rows, method, result.split.horizonPeriods);
  return cohorts.map((cohort) => calculateForecastMetrics(scored, method, cohort));
});
const branches = [...new Set(result.rows.map((row) => row.branch))].sort();
const byBranch = branches.flatMap((branch) => {
  const branchRows = result.rows.filter((row) => row.branch === branch);
  return methods.map((method) => calculateForecastMetrics(
    buildScoredRows(branchRows, method, result.split.horizonPeriods),
    method,
    'allCatalogue',
  )).map((entry) => ({ branch, ...entry }));
});

const report = {
  generatedAt: new Date().toISOString(),
  datasetSha256: createHash('sha256').update(datasetBytes).digest('hex'),
  metadata: result.metadata,
  split: result.split,
  checks: result.checks,
  metrics,
  byBranch,
  rows: result.rows.map((row) => ({
    ...row,
    previousPeriodForecast: buildScoredRows([row], 'previousPeriod', result.split.horizonPeriods)[0]!.forecast,
    movingAverageForecast: buildScoredRows([row], 'movingAverage', result.split.horizonPeriods)[0]!.forecast,
  })),
};

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.error(`Forecast accuracy report written to ${outputPath}`);
scoresSummary(metrics);

function scoresSummary(entries: typeof metrics): void {
  for (const entry of entries) {
    const m = entry.metrics;
    console.error(
      `${entry.method.padEnd(14)} ${entry.cohort.padEnd(20)} MAE=${m.mae ?? 'n/a'} RMSE=${m.rmse ?? 'n/a'} WAPE=${m.wape ?? 'n/a'}%`,
    );
  }
}
