/**
 * Accuracy measures for the forecast evaluation.
 *
 * MAE, RMSE and WAPE are primary. MAPE is computed only over rows with non-zero
 * actual demand and is labelled with its coverage, because the shop's demand is
 * frequently zero and an unqualified MAPE would be undefined or misleading.
 */

export type ForecastCohort = 'allCatalogue' | 'activeTrainingDemand';
export type ForecastMethod = 'regression' | 'previousPeriod' | 'movingAverage';

export interface ForecastScoredRow {
  branch: string;
  sku: string;
  activeTrainingDemand: boolean;
  actualDemand: number;
  forecast: number;
}

export interface ForecastMetrics {
  products: number;
  actualUnits: number;
  forecastUnits: number;
  absoluteError: number;
  squaredError: number;
  mae: number | null;
  rmse: number | null;
  wape: number | null;
  mapeNonZeroActual: number | null;
  nonZeroActualProducts: number;
}

export interface ForecastMetricSet {
  method: ForecastMethod;
  cohort: ForecastCohort;
  metrics: ForecastMetrics;
}

function round(value: number, places = 3): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

export function calculateForecastMetrics(
  rows: readonly ForecastScoredRow[],
  method: ForecastMethod,
  cohort: ForecastCohort,
): ForecastMetricSet {
  const cohortRows = cohort === 'activeTrainingDemand'
    ? rows.filter((row) => row.activeTrainingDemand)
    : rows;
  let actualUnits = 0;
  let forecastUnits = 0;
  let absoluteError = 0;
  let squaredError = 0;
  let mapeSum = 0;
  let nonZeroActualProducts = 0;

  for (const row of cohortRows) {
    const error = row.forecast - row.actualDemand;
    actualUnits += row.actualDemand;
    forecastUnits += row.forecast;
    absoluteError += Math.abs(error);
    squaredError += error * error;
    if (row.actualDemand > 0) {
      mapeSum += Math.abs(error) / row.actualDemand;
      nonZeroActualProducts += 1;
    }
  }

  const products = cohortRows.length;
  return {
    method,
    cohort,
    metrics: {
      products,
      actualUnits,
      forecastUnits,
      absoluteError,
      squaredError,
      mae: products === 0 ? null : round(absoluteError / products),
      rmse: products === 0 ? null : round(Math.sqrt(squaredError / products)),
      wape: actualUnits === 0 ? null : round((absoluteError / actualUnits) * 100, 1),
      mapeNonZeroActual: nonZeroActualProducts === 0 ? null : round((mapeSum / nonZeroActualProducts) * 100, 1),
      nonZeroActualProducts,
    },
  };
}
