import type { ForecastEvaluationRow } from './forecastEvaluation.js';
import type { ForecastMethod, ForecastScoredRow } from './forecastMetrics.js';

/**
 * Naive forecasts using exactly the same catalogue, training periods and
 * horizon as the implemented regression. They exist to answer whether the
 * added trend complexity earns its error, not to replace the study's method.
 */

export type BaselineMethod = Extract<ForecastMethod, 'previousPeriod' | 'movingAverage'>;

export function baselineForecast(
  row: ForecastEvaluationRow,
  method: BaselineMethod,
  horizonPeriods: number,
): number {
  const periods = row.periodTotals;
  if (periods.length === 0) return 0;
  const estimate = method === 'previousPeriod'
    ? periods[periods.length - 1] ?? 0
    : periods.reduce((sum, value) => sum + value, 0) / periods.length;
  return Math.round(Math.max(0, estimate) * horizonPeriods);
}

export function buildScoredRows(
  rows: readonly ForecastEvaluationRow[],
  method: ForecastMethod,
  horizonPeriods: number,
): readonly ForecastScoredRow[] {
  return rows.map((row) => ({
    branch: row.branch,
    sku: row.sku,
    activeTrainingDemand: row.periodTotals.some((value) => value > 0),
    actualDemand: row.actualDemand,
    forecast: method === 'regression'
      ? row.regressionForecast
      : baselineForecast(row, method, horizonPeriods),
  }));
}
