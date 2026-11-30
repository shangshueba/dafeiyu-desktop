import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SM = require('../src/shared/smart-money-core');
const { createSmartMoneyService } = require('../src/main/smart-money-service');

const WALLET = '0x1111111111111111111111111111111111111111';
const ROUTER = '0x2222222222222222222222222222222222222222';
const TOKEN = '0x3333333333333333333333333333333333333333';

test('smart-money-service: emitSampleEvent preserves custom wallet remark, color, sound, and GMGN URL', t => {
  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    offlineMode: true,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyWallets: [{
        id: 'w1',
        chain: 'sol',
        address: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
        label: '麻吉大哥',
        color: '#2563eb',
        sound: 'bell',
        enabled: true
      }]
    })
  });
  t.after(() => service.stop());

  const emitted = [];
  service.on('event', e => emitted.push(e));

  const sample = service.emitSampleEvent('buy');
  assert.equal(emitted.length, 1);
  assert.equal(sample.walletLabel, '麻吉大哥');
  assert.equal(sample.walletColor, '#2563eb');
  assert.equal(sample.walletSound, 'bell');
  assert.equal(sample.chain, 'sol');
  assert.equal(sample.chainName, 'Solana');
  assert.ok(sample.gmgnUrl.startsWith('https://gmgn.ai/sol/token/'));
});

test('smart-money-service: processes EVM WS swap log once, enriches token metadata, and cleanly stops', async t => {
  const sockets = [];
  class FakeWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 1;
      sockets.push(this);
      queueMicrotask(() => this.emit('open'));
    }
    send() {}
    terminate() {
      this.readyState = 3;
      this.emit('close');
    }
  }

  let writes = 0;
  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => { writes++; } },
    persistDebounceMs: 0,
    WebSocketClass: FakeWs,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyWallets: [{
        id: 'sm-bsc',
        chain: 'bsc',
        address: WALLET,
        label: '币安榜一',
        color: '#7c3aed',
        enabled: true
      }]
    }),
    fetcher: async (url, init) => {
      if (String(url).includes('dexscreener.com')) {
        return {
          ok: true,
          json: async () => ({
            pairs: [{
              chainId: 'bsc',
              baseToken: { address: TOKEN, symbol: 'PEPEBNB', name: 'Pepe BNB' },
              quoteToken: { symbol: 'WBNB' },
              priceUsd: '0.0042',
              fdv: 4200000,
              liquidity: { usd: 150000 },
              volume: { h24: 500000 }
            }]
          })
        };
      }
      const rpc = JSON.parse(init.body);
      if (rpc.method === 'eth_getTransactionReceipt') {
        return {
          ok: true,
          json: async () => ({
            result: {
              transactionHash: '0xtxswap1',
              status: '0x1',
              blockNumber: '0x22',
              logs: [{
                address: TOKEN,
                topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER), SM.padAddressTopic(WALLET)],
                data: '0x' + (1000n * 10n ** 18n).toString(16).padStart(64, '0')
              }]
            }
          })
        };
      }
      if (rpc.method === 'eth_getTransactionByHash') {
        return {
          ok: true,
          json: async () => ({
            result: {
              hash: '0xtxswap1',
              from: WALLET,
              to: ROUTER,
              value: '0x' + (1000000000000000000n).toString(16),
              input: '0x7ff36ab5'
            }
          })
        };
      }
      if (rpc.method === 'eth_call') {
        return { ok: true, json: async () => ({ result: '0x' + (18).toString(16).padStart(64, '0') }) };
      }
      return { ok: true, json: async () => ({ result: null }) };
    }
  });
  t.after(() => service.stop());

  const pushed = [];
  service.on('event', e => pushed.push(e));
  service.start();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(sockets.length, 1);

  const subMsg = JSON.stringify({
    method: 'eth_subscription',
    params: {
      result: {
        transactionHash: '0xtxswap1',
        address: TOKEN,
        topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER), SM.padAddressTopic(WALLET)]
      }
    }
  });
  // Emit duplicate notifications; only 1 event must fire
  sockets[0].emit('message', subMsg);
  sockets[0].emit('message', subMsg);
  await new Promise(r => setTimeout(r, 40));

  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].chainName, 'BSC');
  assert.equal(pushed[0].side, 'buy');
  assert.equal(pushed[0].walletLabel, '币安榜一');
  assert.equal(pushed[0].walletColor, '#7c3aed');
  assert.equal(pushed[0].tokenSymbol, 'PEPEBNB');
  assert.equal(pushed[0].gmgnUrl, `https://gmgn.ai/bsc/token/${TOKEN}`);
  assert.ok(writes >= 1);

  service.stop();
  assert.equal(sockets[0].readyState, 3);
});

test('smart-money-service: chunks >100 EVM wallet subscriptions without hitting RPC topic limits', async t => {
  const sent = [];
  class FakeWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 1;
      queueMicrotask(() => this.emit('open'));
    }
    send(payload) { sent.push(JSON.parse(payload)); }
    terminate() { this.readyState = 3; }
  }

  const wallets = Array.from({ length: 120 }, (_, i) => ({
    id: `w-${i}`,
    chain: 'bsc',
    address: '0x' + (i + 5000).toString(16).padStart(40, '0'),
    label: `W${i}`,
    color: '#e11d48',
    sound: 'fanfare',
    enabled: true
  }));

  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    WebSocketClass: FakeWs,
    getSettings: () => ({ smartMoneyEnabled: true, smartMoneyWallets: wallets })
  });
  t.after(() => service.stop());

  service.start();
  await new Promise(r => setTimeout(r, 20));
  const subs = sent.filter(m => m.method === 'eth_subscribe');
  // 120 wallets -> 2 chunks (100 + 20) x 2 directions (in + out) = 4 subscriptions
  assert.equal(subs.length, 4);
  assert.equal(subs[0].params[1].topics[2].length, 100);
  assert.equal(subs[2].params[1].topics[2].length, 20);
});
