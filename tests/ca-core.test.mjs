import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const caCore = require('../src/shared/ca-core');
const { createCaService } = require('../src/main/ca-service');

test('ca-core: extracts Solana and EVM addresses from raw text and URLs', () => {
  const evm = caCore.extractContractAddress('https://gmgn.ai/bsc/token/0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c?tab=trades');
  assert.deepEqual(evm, { chainHint: 'evm', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c' });

  const sol = caCore.extractContractAddress('  So11111111111111111111111111111111111111112  ');
  assert.deepEqual(sol, { chainHint: 'solana', address: 'So11111111111111111111111111111111111111112' });

  assert.equal(caCore.extractContractAddress('not a contract address'), null);
});

test('ca-core: selects highest-liquidity base pair and formats snapshot + GMGN URL', () => {
  const addr = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
  const pairs = [
    { chainId: 'bsc', dexId: 'pancakeswap', baseToken: { address: addr, symbol: 'WBNB', name: 'Wrapped BNB' }, priceUsd: '550', liquidity: { usd: 10000 }, volume: { h24: 50000 } },
    { chainId: 'bsc', dexId: 'pancakeswap', baseToken: { address: addr, symbol: 'WBNB', name: 'Wrapped BNB' }, priceUsd: '556.2', liquidity: { usd: 8000000 }, volume: { h24: 12000000 }, marketCap: 850000000, priceChange: { h24: 2.35 } }
  ];
  const best = caCore.selectBestPair(pairs, addr);
  const snap = caCore.formatCaSnapshot(best, addr);
  assert.equal(snap.priceText, '$556.2');
  assert.equal(snap.liquidityText, '$8.00M');
  assert.equal(snap.change24h.text, '+2.35%');
  assert.equal(snap.gmgnUrl, `https://gmgn.ai/bsc/token/${addr}`);
});

test('ca-core: strict auto-clipboard CA detection accepts real tokens and rejects false positives', () => {
  // True positives
  assert.deepEqual(
    caCore.extractAutoClipboardCa('0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'),
    { chainHint: 'evm', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', source: 'exact' }
  );
  assert.deepEqual(
    caCore.extractAutoClipboardCa('  So11111111111111111111111111111111111111112  '),
    { chainHint: 'solana', address: 'So11111111111111111111111111111111111111112', source: 'exact' }
  );
  assert.deepEqual(
    caCore.extractAutoClipboardCa('https://gmgn.ai/bsc/token/0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c?tab=trades'),
    { chainHint: 'evm', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', source: 'url' }
  );
  assert.deepEqual(
    caCore.extractAutoClipboardCa('https://solscan.io/token/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'),
    { chainHint: 'solana', address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', source: 'url' }
  );
  assert.deepEqual(
    caCore.extractAutoClipboardCa('CA: 7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr'),
    { chainHint: 'solana', address: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', source: 'snippet' }
  );
  assert.deepEqual(
    caCore.extractAutoClipboardCa('New coin 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c on BSC'),
    { chainHint: 'evm', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', source: 'snippet' }
  );

  // False positives rejected
  const rejects = [
    '',
    'hello world',
    '今天大盘反弹不错，记得注意仓位管理。',
    '0x0000000000000000000000000000000000000000',
    '0x000000000000000000000000000000000000dead',
    // 64-hex transaction hash (NOT 40-hex CA)
    '0x4a7f2b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a',
    'tx: 0x4a7f2b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a',
    // Wallet / explorer non-token links
    'https://etherscan.io/tx/0x4a7f2b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a',
    'https://etherscan.io/address/0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    'https://gmgn.ai/sol/address/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    // Generic non-crypto URL & file path containing long IDs
    'https://github.com/org/repo/commit/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    '/Users/alice/Documents/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/notes.txt',
    // UUID / 32-hex MD5 / repeated chars / wallet prompt / JWT
    '550e8400-e29b-41d4-a716-446655440000',
    'd41d8cd98f00b204e9800998ecf8427e',
    '11111111111111111111111111111111',
    '我的钱包地址: 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    'ThisIsAVeryLongCamelCaseJavaScriptVariableNameWithoutDigits'
  ];
  for (const sample of rejects) {
    assert.equal(caCore.extractAutoClipboardCa(sample), null, `Should reject: ${sample}`);
  }
});

test('ca-service: lookupAutoClipboardText verifies token pool and fails silently on non-tokens', async () => {
  const addr = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
  const serviceHit = createCaService({
    fetcher: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        pairs: [{
          chainId: 'bsc',
          dexId: 'pancakeswap',
          baseToken: { address: addr, symbol: 'WBNB', name: 'Wrapped BNB' },
          priceUsd: '600',
          liquidity: { usd: 5000000 },
          volume: { h24: 10000000 }
        }]
      })
    })
  });
  const snap = await serviceHit.lookupAutoClipboardText(addr);
  assert.equal(snap?.symbol, 'WBNB');

  // Empty pairs (e.g. a personal wallet address copied cleanly) must resolve to null silently
  const serviceEmpty = createCaService({
    fetcher: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ pairs: [] })
    })
  });
  assert.equal(await serviceEmpty.lookupAutoClipboardText(addr), null);
  assert.equal(await serviceEmpty.lookupAutoClipboardText('ordinary text'), null);
});
