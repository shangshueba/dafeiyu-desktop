import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const alertsCore = require('../src/shared/alerts-core');

test('alerts-core: normalizes symbols and detects target price crossing with once lock', () => {
  assert.equal(alertsCore.normalizeSymbol('btc'), 'BTCUSDT');
  assert.equal(alertsCore.normalizeSymbol('SOL/USDT'), 'SOLUSDT');

  const rule = alertsCore.sanitizeRule({
    type: 'target',
    symbol: 'btc',
    direction: 'above',
    targetPrice: 100000,
    repeat: 'once'
  });
  const rules = [rule];

  assert.equal(alertsCore.evaluateTick({ symbol: 'BTCUSDT', price: 99900, prevPrice: 99500, now: 1000, rules }).length, 0);

  const hits = alertsCore.evaluateTick({ symbol: 'BTCUSDT', price: 100100, prevPrice: 99900, now: 2000, rules });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].petAction, 'profit');
  assert.equal(rules[0].enabled, false);
});

test('alerts-core: triggers volatility alert and enforces cooldown', () => {
  const buf = new alertsCore.PriceWindowBuffer({ bucketMs: 1000 });
  const rule = alertsCore.sanitizeRule({
    type: 'volatility',
    symbol: 'ETHUSDT',
    windowMinutes: 5,
    thresholdPercent: 3,
    direction: 'down',
    cooldownMs: 300000
  });
  const rules = [rule];

  buf.push('ETHUSDT', 3000, 1000);
  const events1 = alertsCore.evaluateTick({ symbol: 'ETHUSDT', price: 2890, prevPrice: 2950, now: 60000, rules, windowBuffer: buf });
  assert.equal(events1.length, 1);
  assert.equal(events1[0].direction, 'down');
  assert.equal(events1[0].petAction, 'comfort');

  const events2 = alertsCore.evaluateTick({ symbol: 'ETHUSDT', price: 2800, prevPrice: 2890, now: 120000, rules, windowBuffer: buf });
  assert.equal(events2.length, 0);
});
