import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateLoaderBudget } from './opsData.ts';

test('evaluateLoaderBudget flags warning within 300B of Shopify 10KB cap and degraded above it', () => {
  assert.deepEqual(evaluateLoaderBudget(9200), { status: 'healthy', headroomBytes: 800, pctUsed: 92 });
  assert.deepEqual(evaluateLoaderBudget(9824), { status: 'warning', headroomBytes: 176, pctUsed: 98.2 });
  assert.deepEqual(evaluateLoaderBudget(10_050), { status: 'degraded', headroomBytes: -50, pctUsed: 100.5 });
});
