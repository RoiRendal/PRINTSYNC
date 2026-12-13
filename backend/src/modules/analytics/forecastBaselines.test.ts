import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineForecast, buildScoredRows } from './forecastBaselines.js';
import type { ForecastEvaluationRow } from './forecastEvaluation.js';

const row: ForecastEvaluationRow = {
  branch: 'BAL',
  sku: 'TEST',
  periodTotals: [1, 3, 5],
  actualDemand: 7,
  regressionForecast: 9,
};

test('previous-period baseline scales the last observed period to the horizon', () => {
  assert.equal(baselineForecast(row, 'previousPeriod', 1.5), 8);
});

test('moving-average baseline uses all training periods and the same horizon', () => {
  assert.equal(baselineForecast(row, 'movingAverage', 1.5), 5);
});

test('scored rows carry active-history status and the selected method forecast', () => {
  const scored = buildScoredRows([row], 'regression', 1.5);
  assert.deepEqual(scored, [{
    branch: 'BAL',
    sku: 'TEST',
    activeTrainingDemand: true,
    actualDemand: 7,
    forecast: 9,
  }]);
});
