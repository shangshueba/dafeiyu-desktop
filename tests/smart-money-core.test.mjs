import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SM = require('../src/shared/smart-money-core');

const WALLET_EVM = '0x1111111111111111111111111111111111111111';
const ROUTER_EVM = '0x2222222222222222222222222222222222222222';
const TOKEN_EVM = '0x3333333333333333333333333333333333333333';
const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955';
const WBNB_BSC = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c';

const WALLET_SOL = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const TOKEN_SOL = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const USDC_SOL = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function u256Hex(n) {
  return '0x' + BigInt(n).toString(16).padStart(64, '0');
}

test('smart-money-core: validates, deduplicates, sanitizes colors, and formats GMGN URLs', () => {
  const wallets = SM.sanitizeWallets([
    { chain: 'bsc', address: WALLET_EVM.toUpperCase(), label: '榜一大哥', color: '#2563EB' },
    { chain: 'bsc', address: WALLET_EVM.toLowerCase(), label: '重复应被过滤', color: '#000000' },
    { chain: 'sol', address: WALLET_SOL, label: 'SOL 猎手', color: 'bad-color' },
    { chain: 'bsc', address: 'not-an-address', label: 'bad' }
  ]);
  assert.equal(wallets.length, 2);
  assert.equal(wallets[0].address, WALLET_EVM.toLowerCase());
  assert.equal(wallets[0].color, '#2563eb');
  assert.equal(wallets[1].address, WALLET_SOL);
  assert.equal(wallets[1].color, SM.PRESET_COLORS[0]);

  assert.equal(SM.gmgnTokenUrl('sol', TOKEN_SOL), `https://gmgn.ai/sol/token/${TOKEN_SOL}`);
  assert.equal(SM.gmgnTokenUrl('bsc', TOKEN_EVM), `https://gmgn.ai/bsc/token/${TOKEN_EVM}`);
  assert.equal(SM.txExplorerUrl('bsc', '0xabc'), 'https://bscscan.com/tx/0xabc');
});

test('smart-money-core: parses EVM buys (native BNB / USDT), sells (WBNB Withdrawal), and ignores plain transfers', () => {
  // 1. Native BNB buy
  const buyBnb = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: WALLET_EVM, to: ROUTER_EVM, value: '0x' + (2000000000000000000n).toString(16), input: '0x7ff36ab5' },
    receipt: {
      transactionHash: '0xtxbuybnb',
      status: '0x1',
      blockNumber: '0x10',
      logs: [{
        address: TOKEN_EVM,
        topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER_EVM), SM.padAddressTopic(WALLET_EVM)],
        data: u256Hex(500000n * 10n ** 18n)
      }]
    }
  });
  assert.ok(buyBnb);
  assert.equal(buyBnb.side, 'buy');
  assert.equal(buyBnb.tokenAddress, TOKEN_EVM);
  assert.equal(buyBnb.quoteSymbol, 'BNB');
  assert.equal(buyBnb.quoteAmount, 2);

  // 2. USDT buy
  const buyUsdt = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: WALLET_EVM, to: ROUTER_EVM, value: '0x0', input: '0x38ed1739' },
    receipt: {
      transactionHash: '0xtxbuyusdt',
      status: '0x1',
      logs: [
        {
          address: USDT_BSC,
          topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(ROUTER_EVM)],
          data: u256Hex(1500n * 10n ** 18n)
        },
        {
          address: TOKEN_EVM,
          topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER_EVM), SM.padAddressTopic(WALLET_EVM)],
          data: u256Hex(250000n * 10n ** 18n)
        }
      ]
    }
  });
  assert.ok(buyUsdt);
  assert.equal(buyUsdt.side, 'buy');
  assert.equal(buyUsdt.quoteSymbol, 'USDT');
  assert.equal(buyUsdt.quoteAmount, 1500);

  // 3. Sell to WBNB Withdrawal
  const sellBnb = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: WALLET_EVM, to: ROUTER_EVM, value: '0x0', input: '0x18cbafe5' },
    receipt: {
      transactionHash: '0xtxsellbnb',
      status: '0x1',
      logs: [
        {
          address: TOKEN_EVM,
          topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(ROUTER_EVM)],
          data: u256Hex(250000n * 10n ** 18n)
        },
        {
          address: WBNB_BSC,
          topics: [SM.WITHDRAWAL_TOPIC, SM.padAddressTopic(ROUTER_EVM)],
          data: u256Hex(3500000000000000000n)
        }
      ]
    }
  });
  assert.ok(sellBnb);
  assert.equal(sellBnb.side, 'sell');
  assert.equal(sellBnb.quoteSymbol, 'BNB');
  assert.equal(sellBnb.quoteAmount, 3.5);

  // 4. Plain ERC-20 transfer must be ignored
  const plainTransfer = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: WALLET_EVM, to: TOKEN_EVM, value: '0x0', input: '0xa9059cbb00000000' },
    receipt: {
      transactionHash: '0xplain',
      status: '0x1',
      logs: [{
        address: TOKEN_EVM,
        topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(ROUTER_EVM)],
        data: u256Hex(100n * 10n ** 18n)
      }]
    }
  });
  assert.equal(plainTransfer, null);
});

test('smart-money-core: parses Solana SOL buy, USDC sell, and rejects failed tx', () => {
  const solBuy = SM.parseSolanaTxSwap({
    walletAddress: WALLET_SOL,
    signature: 'sigBuy1',
    tx: {
      blockTime: 1796050000,
      transaction: { message: { accountKeys: [{ pubkey: WALLET_SOL }, '11111111111111111111111111111111'] } },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0],
        postBalances: [2_499_995_000, 0],
        preTokenBalances: [],
        postTokenBalances: [{ owner: WALLET_SOL, mint: TOKEN_SOL, uiTokenAmount: { uiAmountString: '1250.5' } }]
      }
    }
  });
  assert.ok(solBuy);
  assert.equal(solBuy.side, 'buy');
  assert.equal(solBuy.tokenAddress, TOKEN_SOL);
  assert.equal(solBuy.quoteSymbol, 'SOL');
  assert.equal(solBuy.quoteAmount, 2.5);
  assert.equal(solBuy.tokenAmount, 1250.5);

  const solSellUsdc = SM.parseSolanaTxSwap({
    walletAddress: WALLET_SOL,
    signature: 'sigSell1',
    tx: {
      blockTime: 1796050100,
      transaction: { message: { accountKeys: [WALLET_SOL] } },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [2_000_000_000],
        postBalances: [1_999_995_000],
        preTokenBalances: [
          { owner: WALLET_SOL, mint: TOKEN_SOL, uiTokenAmount: { uiAmountString: '500' } },
          { owner: WALLET_SOL, mint: USDC_SOL, uiTokenAmount: { uiAmountString: '100' } }
        ],
        postTokenBalances: [
          { owner: WALLET_SOL, mint: TOKEN_SOL, uiTokenAmount: { uiAmountString: '0' } },
          { owner: WALLET_SOL, mint: USDC_SOL, uiTokenAmount: { uiAmountString: '520.25' } }
        ]
      }
    }
  });
  assert.ok(solSellUsdc);
  assert.equal(solSellUsdc.side, 'sell');
  assert.equal(solSellUsdc.quoteSymbol, 'USDC');
  assert.equal(solSellUsdc.quoteAmount, 420.25);

  const failed = SM.parseSolanaTxSwap({
    walletAddress: WALLET_SOL,
    signature: 'sigFail',
    tx: { meta: { err: { InstructionError: [0, 'Custom'] } } }
  });
  assert.equal(failed, null);
});
