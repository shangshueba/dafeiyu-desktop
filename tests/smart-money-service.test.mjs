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
      smartMoneyEvmChains: ['bsc'],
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
    getSettings: () => ({ smartMoneyEnabled: true, smartMoneyEvmChains: ['bsc'], smartMoneyWallets: wallets })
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

test('smart-money-service: reconnect() tears down dead socket and opens fresh WS connection immediately', async t => {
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

  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    WebSocketClass: FakeWs,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyEvmChains: ['bsc'],
      smartMoneyWallets: [{ id: 'w1', chain: 'bsc', address: WALLET, label: 'Test', color: '#e11d48', enabled: true }]
    })
  });
  t.after(() => service.stop());

  service.start();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(sockets.length, 1);

  service.reconnect();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(sockets[0].readyState, 3);
  assert.equal(sockets.length, 2);
  assert.equal(service.getStatus().wsStatus, 'connected');
});

test('smart-money-service: retries lagging EVM RPC nulls and does not blacklist seenKeys on transient failure', async t => {
  let receiptCalls = 0;
  let stored = { events: [], seenKeys: [] };
  class FakeWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() { super(); this.readyState = 1; queueMicrotask(() => this.emit('open')); }
    send() {}
    terminate() { this.readyState = 3; }
  }

  const service = createSmartMoneyService({
    historyStore: {
      read: () => stored,
      write: data => { stored = data; }
    },
    persistDebounceMs: 0,
    WebSocketClass: FakeWs,
    txRetryDelaysMs: [0, 10, 10],
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyWallets: [{ id: 'w1', chain: 'bsc', address: WALLET, label: 'Retry', color: '#e11d48', enabled: true }]
    }),
    fetcher: async (url, init) => {
      if (String(url).includes('dexscreener.com')) {
        return { ok: true, json: async () => ({ pairs: [] }) };
      }
      const rpc = JSON.parse(init.body);
      if (rpc.method === 'eth_getTransactionReceipt') {
        receiptCalls++;
        if (receiptCalls <= 3) {
          return { ok: true, json: async () => ({ result: null }) };
        }
        return {
          ok: true,
          json: async () => ({
            result: {
              transactionHash: '0xtxretry1',
              status: '0x1',
              blockNumber: '0x25',
              logs: [{
                address: TOKEN,
                topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER), SM.padAddressTopic(WALLET)],
                data: '0x' + (500n * 10n ** 18n).toString(16).padStart(64, '0')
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
              hash: '0xtxretry1',
              from: WALLET,
              to: ROUTER,
              value: '0x' + (500000000000000000n).toString(16),
              input: '0x7ff36ab5'
            }
          })
        };
      }
      return { ok: true, json: async () => ({ result: '0x' + (18).toString(16).padStart(64, '0') }) };
    }
  });
  t.after(() => service.stop());

  const pushed = [];
  service.on('event', e => pushed.push(e));
  service.start();
  await new Promise(r => setTimeout(r, 15));

  await service.processEvmTx('bsc', '0xtxretry1', [WALLET]);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].side, 'buy');
  assert.equal(pushed[0].quoteAmountText, '0.5');
  assert.ok(receiptCalls >= 4);
  assert.ok(stored.seenKeys.includes(`bsc:0xtxretry1:${WALLET}`));
});

test('smart-money-service: does not blacklist Solana signature when getTransaction returns null across retries', async t => {
  const WALLET_SOL = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
  const TOKEN_SOL = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
  let returnNull = true;
  let stored = { events: [], seenKeys: [] };
  class FakeWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() { super(); this.readyState = 1; queueMicrotask(() => this.emit('open')); }
    send() {}
    terminate() { this.readyState = 3; }
  }

  const service = createSmartMoneyService({
    historyStore: { read: () => stored, write: data => { stored = data; } },
    persistDebounceMs: 0,
    WebSocketClass: FakeWs,
    txRetryDelaysMs: [0, 5],
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyWallets: [{ id: 'w-sol', chain: 'sol', address: WALLET_SOL, label: 'SolRetry', color: '#2563eb', enabled: true }]
    }),
    fetcher: async (url, init) => {
      if (String(url).includes('dexscreener.com')) {
        return { ok: true, json: async () => ({ pairs: [] }) };
      }
      const rpc = JSON.parse(init.body);
      if (rpc.method === 'getTransaction') {
        if (returnNull) return { ok: true, json: async () => ({ result: null }) };
        return {
          ok: true,
          json: async () => ({
            result: {
              blockTime: 1796050000,
              transaction: { message: { accountKeys: [{ pubkey: WALLET_SOL, signer: true }, '11111111111111111111111111111111'] } },
              meta: {
                err: null,
                fee: 5000,
                preBalances: [5_000_000_000, 0],
                postBalances: [3_999_995_000, 0],
                preTokenBalances: [],
                postTokenBalances: [{ owner: WALLET_SOL, mint: TOKEN_SOL, uiTokenAmount: { uiAmountString: '100' } }]
              }
            }
          })
        };
      }
      return { ok: true, json: async () => ({ result: null }) };
    }
  });
  t.after(() => service.stop());

  const pushed = [];
  service.on('event', e => pushed.push(e));
  service.start();
  await new Promise(r => setTimeout(r, 15));

  // First arrival returns null -> must NOT blacklist signature
  await service.processSolanaTx('sigTransientNull1', WALLET_SOL);
  assert.equal(pushed.length, 0);
  assert.equal(stored.seenKeys.length, 0);

  // Subsequent arrival when RPC catches up succeeds
  returnNull = false;
  await service.processSolanaTx('sigTransientNull1', WALLET_SOL);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].side, 'buy');
  assert.equal(pushed[0].quoteAmountText, '1');
});

test('smart-money-service: heartbeat watchdog terminates silent WS and schedules reconnect', async t => {
  const sockets = [];
  class FakeWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() {
      super();
      this.readyState = 1;
      sockets.push(this);
      queueMicrotask(() => this.emit('open'));
    }
    send() {} // Never sends pong/response
    terminate() {
      this.readyState = 3;
      this.emit('close');
    }
  }

  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    WebSocketClass: FakeWs,
    heartbeatMs: 25,
    heartbeatTimeoutMs: 25,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyWallets: [{ id: 'w1', chain: 'bsc', address: WALLET, label: 'Watchdog', color: '#e11d48', enabled: true }]
    })
  });
  t.after(() => service.stop());

  service.start();
  await new Promise(r => setTimeout(r, 85));
  assert.equal(sockets[0].readyState, 3);
});

test('smart-money-service: universal EVM wallet monitors all 7 enabled EVM chains simultaneously', async t => {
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
    terminate() { this.readyState = 3; this.emit('close'); }
  }

  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    persistDebounceMs: 0,
    WebSocketClass: FakeWs,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyWallets: [{ id: 'sm-evm-1', chain: 'evm', address: WALLET, label: '通用鲸', color: '#2563eb', enabled: true }]
    }),
    fetcher: async (url, init) => {
      if (String(url).includes('dexscreener.com')) {
        return { ok: true, json: async () => ({ pairs: [] }) };
      }
      const rpc = JSON.parse(init.body);
      if (rpc.method === 'eth_getTransactionReceipt') {
        return {
          ok: true,
          json: async () => ({
            result: {
              transactionHash: '0xtxxlayer1',
              status: '0x1',
              logs: [{
                address: TOKEN,
                topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER), SM.padAddressTopic(WALLET)],
                data: '0x' + (200n * 10n ** 18n).toString(16).padStart(64, '0')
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
              hash: '0xtxxlayer1',
              from: WALLET,
              to: ROUTER,
              value: '0x' + (5000000000000000000n).toString(16),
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
  await new Promise(r => setTimeout(r, 25));

  const status = service.getStatus();
  assert.deepEqual(status.activeChains, ['bsc', 'eth', 'base', 'hyperevm', 'robinhood', 'elysium', 'xlayer']);
  assert.equal(status.connectedChains, 7);
  assert.equal(sockets.length, 7);

  await service.processEvmTx('xlayer', '0xtxxlayer1', [WALLET]);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].chain, 'xlayer');
  assert.equal(pushed[0].chainName, 'X Layer');
  assert.equal(pushed[0].quoteSymbol, 'OKB');
  assert.equal(pushed[0].quoteAmountText, '5');
  assert.equal(pushed[0].gmgnUrl, `https://gmgn.ai/xlayer/token/${TOKEN}`);
});

test('smart-money-service: computes inner-pool FDV & price via on-chain totalSupply when DexScreener lacks fdv/pairs', async t => {
  class FakeWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() { super(); this.readyState = 1; queueMicrotask(() => this.emit('open')); }
    send() {}
    terminate() { this.readyState = 3; this.emit('close'); }
  }

  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    persistDebounceMs: 0,
    WebSocketClass: FakeWs,
    quotePriceService: { getUsdPrice: async sym => (sym === 'BNB' ? 600 : (sym === 'SOL' ? 80 : 1)) },
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyEvmChains: ['bsc'],
      smartMoneyWallets: [
        { id: 'w-evm', chain: 'evm', address: WALLET, label: '西瓜', color: '#0891b2', enabled: true },
        { id: 'w-sol', chain: 'sol', address: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin', label: 'SolInner', color: '#2563eb', enabled: true }
      ]
    }),
    fetcher: async (url, init) => {
      if (String(url).includes('dexscreener.com')) {
        // Reproduce exact DexScreener inner-pool case where priceUsd & fdv are missing
        return {
          ok: true,
          json: async () => ({
            pairs: [{
              chainId: 'bsc',
              dexId: 'fourmeme',
              baseToken: { address: TOKEN, symbol: 'EMOTES', name: 'X Emotes' },
              quoteToken: { symbol: 'WBNB' },
              priceUsd: null,
              fdv: null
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
              transactionHash: '0xinner1',
              status: '0x1',
              logs: [{
                address: TOKEN,
                topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER), SM.padAddressTopic(WALLET)],
                // Bought 5,000,000 tokens (0.5% of 1B supply) for 0.25 BNB ($150) -> implied FDV $30K!
                data: '0x' + (5000000n * 10n ** 18n).toString(16).padStart(64, '0')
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
              hash: '0xinner1',
              from: WALLET,
              to: ROUTER,
              value: '0x' + (250000000000000000n).toString(16), // 0.25 BNB
              input: '0x12345678'
            }
          })
        };
      }
      if (rpc.method === 'eth_call') {
        const callData = rpc.params?.[0]?.data;
        if (callData === '0x313ce567') {
          return { ok: true, json: async () => ({ result: '0x' + (18).toString(16).padStart(64, '0') }) };
        }
        if (callData === '0x18160ddd') {
          // 1,000,000,000 * 10^18 totalSupply
          return { ok: true, json: async () => ({ result: '0x' + (1000000000n * 10n ** 18n).toString(16).padStart(64, '0') }) };
        }
        return { ok: true, json: async () => ({ result: '0x' }) };
      }
      if (rpc.method === 'getTransaction') {
        return {
          ok: true,
          json: async () => ({
            result: {
              blockTime: 1796149000,
              transaction: { message: { accountKeys: [{ pubkey: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin', signer: true }, '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'] } },
              meta: {
                err: null,
                fee: 5000,
                preBalances: [2_000_000_000, 0],
                postBalances: [999_995_000, 0], // spent 1 SOL ($80)
                preTokenBalances: [],
                postTokenBalances: [{ owner: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin', mint: 'MintInner111111111111111111111111111111111', uiTokenAmount: { uiAmountString: '2000000' } }] // 2M tokens
              }
            }
          })
        };
      }
      if (rpc.method === 'getTokenSupply') {
        return {
          ok: true,
          json: async () => ({ result: { value: { amount: '1000000000000000', decimals: 6, uiAmount: 1000000000, uiAmountString: '1000000000' } } })
        };
      }
      return { ok: true, json: async () => ({ result: null }) };
    }
  });
  t.after(() => service.stop());

  const pushed = [];
  service.on('event', e => pushed.push(e));
  service.start();
  await new Promise(r => setTimeout(r, 20));

  await service.processEvmTx('bsc', '0xinner1', [WALLET]);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].tokenSymbol, 'EMOTES');
  assert.equal(pushed[0].marketCapText, '$30.0K');
  assert.notEqual(pushed[0].priceText, '');
  assert.notEqual(pushed[0].priceText, '-');

  await service.processSolanaTx('sigSolInner1', '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin');
  assert.equal(pushed.length, 2);
  assert.equal(pushed[1].launchpad, 'Pump.fun');
  assert.equal(pushed[1].marketCapText, '$40.0K'); // 1 SOL ($80) for 2M of 1B -> $40K FDV
  assert.notEqual(pushed[1].priceText, '-');
});

test('smart-money-service: make-before-break periodic rotation promotes fresh WS after ACKs and closes old after overlap', async t => {
  const sockets = [];
  class AckWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor(url) {
      super();
      this.url = url;
      this.idx = sockets.length;
      this.readyState = 1;
      sockets.push(this);
      queueMicrotask(() => this.emit('open'));
    }
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === 'eth_subscribe') {
        queueMicrotask(() => {
          this.emit('message', JSON.stringify({ jsonrpc: '2.0', id: m.id, result: `sub-${this.idx}-${m.id}` }));
        });
      }
    }
    terminate() {
      this.readyState = 3;
      this.emit('close');
    }
  }

  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    WebSocketClass: AckWs,
    rotateIntervalMs: 45,
    rotateOverlapMs: 25,
    heartbeatMs: 5000,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyEvmChains: ['bsc'],
      smartMoneyWallets: [{ id: 'w1', chain: 'evm', address: WALLET, label: 'Rotate', color: '#2563eb', enabled: true }]
    })
  });
  t.after(() => service.stop());

  service.start();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].readyState, 1);

  // Wait past first rotation + overlap
  await new Promise(r => setTimeout(r, 70));
  assert.ok(sockets.length >= 2);
  assert.equal(sockets[0].readyState, 3); // old closed cleanly after overlap
  assert.equal(sockets[1].readyState, 1); // promoted socket stays connected
  assert.equal(service.getStatus().wsStatus, 'connected');
});

test('smart-money-service: partial-subscription skew detector triggers rotation when only out-subs fire repeatedly', async t => {
  const sockets = [];
  class SkewWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor(url) {
      super();
      this.idx = sockets.length;
      this.readyState = 1;
      sockets.push(this);
      queueMicrotask(() => this.emit('open'));
    }
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === 'eth_subscribe') {
        queueMicrotask(() => {
          this.emit('message', JSON.stringify({ jsonrpc: '2.0', id: m.id, result: `sub-${this.idx}-${m.id}` }));
        });
      }
    }
    terminate() {
      this.readyState = 3;
      this.emit('close');
    }
  }

  let nowMs = 1_000_000;
  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    WebSocketClass: SkewWs,
    now: () => nowMs,
    rotateIntervalMs: 0,
    rotateOverlapMs: 15,
    skewThreshold: 4,
    skewCooldownMs: 1000,
    heartbeatMs: 5000,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyEvmChains: ['bsc'],
      smartMoneyWallets: [{ id: 'w1', chain: 'evm', address: WALLET, label: 'Skew', color: '#2563eb', enabled: true }]
    })
  });
  t.after(() => service.stop());

  service.start();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(sockets.length, 1);

  // Advance clock past skewCooldownMs after initial connect
  nowMs += 5000;
  // Emit 4 consecutive `out`-only subscription logs (sub id=2 from socket 0) with no `in` logs
  for (let i = 0; i < 4; i++) {
    sockets[0].emit('message', JSON.stringify({
      method: 'eth_subscription',
      params: { subscription: 'sub-0-2', result: { topics: [SM.TRANSFER_TOPIC] } }
    }));
  }

  await new Promise(r => setTimeout(r, 40));
  assert.ok(sockets.length >= 2, 'skew should trigger make-before-break rotation');
  assert.equal(sockets[0].readyState, 3);
  assert.equal(sockets[1].readyState, 1);
});

test('smart-money-service: unacknowledged eth_subscribe timeout terminates stuck socket and schedules reconnect', async t => {
  const sockets = [];
  class SilentAckWs extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() {
      super();
      this.readyState = 1;
      sockets.push(this);
      queueMicrotask(() => this.emit('open'));
    }
    send() {} // Never responds to eth_subscribe
    terminate() {
      this.readyState = 3;
      this.emit('close');
    }
  }

  const service = createSmartMoneyService({
    historyStore: { read: () => ({ events: [], seenKeys: [] }), write: () => {} },
    WebSocketClass: SilentAckWs,
    subAckTimeoutMs: 30,
    heartbeatMs: 5000,
    getSettings: () => ({
      smartMoneyEnabled: true,
      smartMoneyEvmChains: ['bsc'],
      smartMoneyWallets: [{ id: 'w1', chain: 'evm', address: WALLET, label: 'AckTimeout', color: '#2563eb', enabled: true }]
    })
  });
  t.after(() => service.stop());

  service.start();
  await new Promise(r => setTimeout(r, 60));
  assert.equal(sockets[0].readyState, 3);
});
