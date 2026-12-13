import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateForecastMetrics, type ForecastScoredRow } from './forecastMetrics.js';

const rows: readonly ForecastScoredRow[] = [
  { branch: 'BAL', sku: 'A', activeTrainingDemand: true, actualDemand: 3, forecast: 1 },
  { branch: 'BAL', sku: 'B', activeTrainingDemand: true, actualDemand: 1, forecast: 4 },
  { branch: 'NAS', sku: 'C', activeTrainingDemand: false, actualDemand: 0, forecast: 0 },
];

test('metrics report MAE, RMSE and WAPE without dividing by zero demand', () => {
  const result = calculateForecastMetrics(rows, 'regression', 'allCatalogue');
  assert.deepEqual(result.metrics, {
    products: 3,
    actualUnits: 4,
    forecastUnits: 5,
    absoluteError: 5,
    squaredError: 13,
    mae: 1.667,
    rmse: 2.082,
    wape: 125,
    mapeNonZeroActual: 183.3,
    nonZeroActualProducts: 2,
  });
});

test('active-demand cohort excludes catalogue items with no training demand', () => {
  const result = calculateForecastMetrics(rows, 'regression', 'activeTrainingDemand');
  assert.equal(result.metrics.products, 2);
  assert.equal(result.metrics.actualUnits, 4);
});

test('WAPE is null when actual demand is zero', () => {
  const result = calculateForecastMetrics([rows[2]!], 'regression', 'allCatalogue');
  assert.equal(result.metrics.wape, null);
  assert.equal(result.metrics.mapeNonZeroActual, null);
});
