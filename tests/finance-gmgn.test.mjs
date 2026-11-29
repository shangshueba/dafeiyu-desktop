import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Gmgn = require('../src/shared/gmgn-connection');
const F = require('../src/shared/finance-core');

function jsonResponse(data, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(data)));
        controller.close();
      }
    })
  };
}

test('gmgn-connection: queries manual wallets, caches for 60s, and handles 429 cooldown', async () => {
  let clock = 1795700000000;
  let calls = 0;
  const solWallet = 'So11111111111111111111111111111111111111112';
  const conn = Gmgn.create({
    store: F.memoryStore(),
    now: () => clock,
    wait: async () => {},
    fetcher: async url => {
      calls++;
      if (url.includes('/wallet_profits')) {
        return jsonResponse({ code: 0, data: { list: [{ wallet_address: solWallet, realized_profit: '15.25' }] } });
      }
      if (url.includes('/wallet_token_balance')) {
        return jsonResponse({
          code: 0,
          data: { balances: [{ wallet_address: solWallet, token_address: F.native('sol'), balance: '3.5' }] }
        });
      }
      throw new Error('Unexpected URL: ' + url);
    }
  });

  await conn.save('gmgn_test_api_key_1234', { sol: solWallet }, 'sol');
  const first = await conn.finance('sol');
  assert.equal(first.balance, '3.5');
  assert.equal(first.pnl, '15.25');
  assert.equal(calls, 2);

  clock += 10000;
  const cached = await conn.finance('sol');
  assert.equal(cached.cached, true);
  assert.equal(calls, 2);
});

test('gmgn-connection: enforces rate-limit cooldown on 429', async () => {
  const clock = 1795700000000;
  const solWallet = 'So11111111111111111111111111111111111111112';
  const conn = Gmgn.create({
    store: F.memoryStore(),
    now: () => clock,
    wait: async () => {},
    fetcher: async () => jsonResponse({ code: 429 }, 429, { 'Retry-After': '120' })
  });

  await conn.save('gmgn_test_api_key_1234', { sol: solWallet }, 'sol');
  const res = await conn.finance('sol');
  assert.match(res.reason, /限频/);
  assert.equal(res.cooldownReason, 'rate-limit');
  assert.ok(res.nextRefreshAt >= clock + 120000);
});
