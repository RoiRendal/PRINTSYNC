import { readFileSync } from 'node:fs';
import { evaluateForecast, type ForecastEvaluationDataset } from '../modules/analytics/forecastEvaluation.js';

const datasetPath = new URL('./data/forecast-evaluation-dataset.json', import.meta.url);
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as ForecastEvaluationDataset;
const result = evaluateForecast(dataset);

console.log(JSON.stringify({
  split: result.split,
  checks: result.checks,
  totals: {
    trainingDemandUnits: result.rows.reduce((sum, row) => sum + row.periodTotals.reduce((a, b) => a + b, 0), 0),
    actualDemandUnits: result.rows.reduce((sum, row) => sum + row.actualDemand, 0),
    regressionForecastUnits: result.rows.reduce((sum, row) => sum + row.regressionForecast, 0),
  },
  rows: result.rows,
}, null, 2));
