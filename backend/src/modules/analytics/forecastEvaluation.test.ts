import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { evaluateForecast, type ForecastEvaluationDataset } from './forecastEvaluation.js';

function loadDataset(): ForecastEvaluationDataset {
  const path = new URL('../../scripts/data/forecast-evaluation-dataset.json', import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8')) as ForecastEvaluationDataset;
}

test('frozen evaluation dataset is de-identified and chronologically split', () => {
  const dataset = loadDataset();
  const forbiddenKeys = ['customer', 'name', 'email', 'phone', 'contact'];
  const dataKeys = [
    ...dataset.inventory.flatMap((row) => Object.keys(row)),
    ...dataset.demand.flatMap((row) => Object.keys(row)),
  ];
  assert.ok(
    dataKeys.every((key) => !forbiddenKeys.includes(key.toLowerCase())),
    'dataset records must not contain customer-identifying fields',
  );
  assert.equal(dataset.inventory.length, 471);
  assert.equal(dataset.demand.length, 175);
  assert.ok(dataset.demand.every((row) => row.date >= '2026-11-04' && row.date <= '2026-11-23'));
  assert.ok(dataset.metadata.trainingWindow.to < dataset.metadata.testWindow.from);
});

test('evaluation fits three production periods and never reads the test window', () => {
  const result = evaluateForecast(loadDataset());
  assert.equal(result.split.periodCount, 3);
  assert.equal(result.checks.trainingRecords, 107);
  assert.equal(result.checks.testRecords, 68);
  assert.equal(result.checks.recordsOutsideBothWindows, 0);
  assert.equal(result.rows.length, 471);
  assert.ok(result.rows.every((row) => row.periodTotals.length === 3));
  const trainingUnits = result.rows.reduce(
    (sum, row) => sum + row.periodTotals.reduce((periodSum, value) => periodSum + value, 0),
    0,
  );
  const actualUnits = result.rows.reduce((sum, row) => sum + row.actualDemand, 0);
  assert.equal(trainingUnits, 234);
  assert.equal(actualUnits, 160);
});

test('evaluation refuses overlapping windows', () => {
  const dataset = loadDataset();
  const overlapping: ForecastEvaluationDataset = {
    ...dataset,
    metadata: {
      ...dataset.metadata,
      testWindow: { from: '2026-11-16', to: '2026-11-23' },
    },
  };
  assert.throws(() => evaluateForecast(overlapping), /leakage/);
});
