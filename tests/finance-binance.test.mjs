import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Binance = require('../src/shared/binance-connection');
const F = require('../src/shared/finance-core');

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(data)));
        controller.close();
      }
    })
  };
}

test('binance-connection: saves credentials, queries assets + daily pnl, and clears cleanly', async () => {
  const dayStart = Math.floor(1795700000000 / 86400000) * 86400000;
  const serverNow = dayStart + 3600000;
  const store = F.memoryStore();
  const conn = Binance.create({
    store,
    now: () => serverNow,
    wait: async () => {},
    fetcher: async url => {
      if (url.includes('/api/v3/time') || url.includes('/fapi/v1/time')) {
        return jsonResponse({ serverTime: serverNow });
      }
      if (url.includes('/sapi/v1/asset/wallet/balance')) {
        return jsonResponse([{ walletName: 'Spot', balance: '120.5', activate: true }]);
      }
      if (url.includes('/fapi/v3/account')) {
        return jsonResponse({ assets: [], positions: [] });
      }
      if (url.includes('/sapi/v1/accountSnapshot')) {
        return jsonResponse({
          code: 200,
          snapshotVos: [{ type: 'SPOT', updateTime: dayStart - 1000, data: { totalAssetOfBtc: '0.002' } }]
        });
      }
      if (url.includes('/api/v3/klines')) {
        const minute = Math.floor((dayStart - 1000) / 60000) * 60000;
        return jsonResponse([[minute, '50000', '50000', '50000', '50000']]);
      }
      if (url.includes('/capital/') || url.includes('/asset/transfer')) {
        return jsonResponse(url.includes('/asset/transfer') ? { total: 0, rows: [] } : []);
      }
      if (url.includes('/fapi/v1/income')) {
        return jsonResponse([]);
      }
      throw new Error('Unexpected URL: ' + url);
    }
  });

  await conn.save('A'.repeat(24), 'B'.repeat(24));
  const res = await conn.finance('daily-pnl');
  assert.equal(res.reason, '');
  assert.equal(res.rows[0].amount, '120.5');
  assert.equal(res.rows[1].label, '今日总盈亏');
  assert.equal(Number(res.rows[1].amount), 20.5);

  const cleared = await conn.clear();
  assert.equal(cleared.configured, false);
});
