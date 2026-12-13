import {
  FORECAST_PERIOD_DAYS,
  MIN_FORECAST_PERIODS,
  fitLinearTrend,
  periodIndexFor,
  projectDemand,
} from './analytics.service.js';

/**
 * Independent, offline evaluation of the implemented inventory forecast.
 *
 * This module does not fetch live data. It consumes a frozen, de-identified
 * snapshot and applies the production periodisation and projection functions to
 * a strictly earlier training window. The held-out test window is never passed
 * to the fit.
 */

export interface ForecastEvaluationMetadata {
  name: string;
  source: string;
  extractionDate: string;
  timeZone: string;
  scope: string;
  inclusionRules: readonly string[];
  fullObservationWindow: { from: string; to: string };
  trainingWindow: { from: string; to: string };
  testWindow: { from: string; to: string };
  forecastHorizonDays: number;
  periodDays: number;
  minimumPeriods: number;
  note: string;
}

export interface InventoryKey {
  branch: string;
  sku: string;
}

export interface DemandRecord extends InventoryKey {
  date: string;
  quantity: number;
  source: string;
  reference: string;
}

export interface ForecastEvaluationDataset {
  metadata: ForecastEvaluationMetadata;
  inventory: readonly InventoryKey[];
  demand: readonly DemandRecord[];
}

export interface ForecastEvaluationRow extends InventoryKey {
  periodTotals: readonly number[];
  actualDemand: number;
  regressionForecast: number;
}

export interface ForecastEvaluationResult {
  metadata: ForecastEvaluationMetadata;
  split: {
    trainingWindow: { from: string; to: string };
    testWindow: { from: string; to: string };
    forecastHorizonDays: number;
    periodDays: number;
    periodCount: number;
    horizonPeriods: number;
  };
  checks: {
    inventoryItems: number;
    demandRecords: number;
    trainingRecords: number;
    testRecords: number;
    recordsOutsideBothWindows: number;
  };
  rows: readonly ForecastEvaluationRow[];
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function dayStartIso(date: string): string {
  assert(/^\d{4}-\d{2}-\d{2}$/.test(date), `Invalid evaluation date: ${date}`);
  return `${date}T00:00:00.000Z`;
}

function dayEndIso(date: string): string {
  return `${date}T23:59:59.999Z`;
}

/** Production periodisation, expressed over whole shop-local calendar dates. */
export function evaluationPeriods(dataset: ForecastEvaluationDataset) {
  const { trainingWindow, testWindow, forecastHorizonDays } = dataset.metadata;
  assert(
    trainingWindow.to < testWindow.from,
    'Forecast evaluation leakage: the test window must start after the training window ends.',
  );
  assert(forecastHorizonDays > 0, 'Forecast horizon must be positive.');

  const from = new Date(dayStartIso(trainingWindow.from));
  const to = new Date(dayEndIso(trainingWindow.to));
  const spanDays = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));
  const periodCount = Math.max(MIN_FORECAST_PERIODS, Math.floor(spanDays / FORECAST_PERIOD_DAYS));
  const periodDays = spanDays / periodCount;
  return {
    from,
    periodCount,
    periodDays,
    horizonPeriods: forecastHorizonDays / periodDays,
  };
}

function keyOf(record: InventoryKey): string {
  return `${record.branch}\u0000${record.sku}`;
}

/**
 * Fit each item from training records only, then forecast over the held-out
 * horizon. Every catalogue item is retained: a no-history item legitimately
 * forecasts zero and is part of the production recommendation table.
 */
export function evaluateForecast(dataset: ForecastEvaluationDataset): ForecastEvaluationResult {
  const { metadata, inventory, demand } = dataset;
  const { from, periodCount, periodDays, horizonPeriods } = evaluationPeriods(dataset);
  const catalogKeys = new Set<string>();
  for (const item of inventory) {
    const key = keyOf(item);
    assert(!catalogKeys.has(key), `Duplicate inventory key: ${item.branch}/${item.sku}`);
    catalogKeys.add(key);
  }

  const periodTotals = new Map<string, number[]>();
  const actual = new Map<string, number>();
  let trainingRecords = 0;
  let testRecords = 0;
  let recordsOutsideBothWindows = 0;

  for (const row of demand) {
    const key = keyOf(row);
    assert(catalogKeys.has(key), `Demand references unknown inventory key: ${row.branch}/${row.sku}`);
    assert(Number.isInteger(row.quantity) && row.quantity > 0, `Invalid demand quantity: ${row.quantity}`);

    if (row.date >= metadata.trainingWindow.from && row.date <= metadata.trainingWindow.to) {
      assert(
        row.date < metadata.testWindow.from,
        'Forecast evaluation leakage: a training record falls inside the test window.',
      );
      trainingRecords += 1;
      const periods = periodTotals.get(key) ?? new Array<number>(periodCount).fill(0);
      const index = periodIndexFor(dayStartIso(row.date), from, periodDays, periodCount);
      periods[index] = (periods[index] ?? 0) + row.quantity;
      periodTotals.set(key, periods);
    } else if (row.date >= metadata.testWindow.from && row.date <= metadata.testWindow.to) {
      testRecords += 1;
      actual.set(key, (actual.get(key) ?? 0) + row.quantity);
    } else {
      recordsOutsideBothWindows += 1;
    }
  }

  const rows = inventory.map((item) => {
    const key = keyOf(item);
    const periods = periodTotals.get(key) ?? new Array<number>(periodCount).fill(0);
    const trend = fitLinearTrend(periods);
    return {
      branch: item.branch,
      sku: item.sku,
      periodTotals: periods,
      actualDemand: actual.get(key) ?? 0,
      regressionForecast: Math.round(projectDemand(trend, periodCount, horizonPeriods)),
    };
  });

  return {
    metadata,
    split: {
      trainingWindow: metadata.trainingWindow,
      testWindow: metadata.testWindow,
      forecastHorizonDays: metadata.forecastHorizonDays,
      periodDays,
      periodCount,
      horizonPeriods,
    },
    checks: {
      inventoryItems: inventory.length,
      demandRecords: demand.length,
      trainingRecords,
      testRecords,
      recordsOutsideBothWindows,
    },
    rows,
  };
}
