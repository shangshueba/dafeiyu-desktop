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

test('smart-money-core: validates, deduplicates, sanitizes colors, sounds, capacity, and formats GMGN URLs', () => {
  const wallets = SM.sanitizeWallets([
    { chain: 'bsc', address: WALLET_EVM.toUpperCase(), label: '榜一大哥', color: '#2563EB', sound: 'bell' },
    { chain: 'bsc', address: WALLET_EVM.toLowerCase(), label: '重复应被过滤', color: '#000000', sound: 'cash' },
    { chain: 'sol', address: WALLET_SOL, label: 'SOL 猎手', color: 'bad-color', sound: 'invalid-sound' },
    { chain: 'bsc', address: 'not-an-address', label: 'bad' }
  ]);
  assert.equal(wallets.length, 2);
  assert.equal(wallets[0].address, WALLET_EVM.toLowerCase());
  assert.equal(wallets[0].color, '#2563eb');
  assert.equal(wallets[0].sound, 'bell');
  assert.equal(wallets[1].address, WALLET_SOL);
  assert.equal(wallets[1].color, SM.PRESET_COLORS[0]);
  assert.equal(wallets[1].sound, '');

  // Capacity supports 120+ wallets (> previous 40 cap)
  const many = Array.from({ length: 120 }, (_, i) => ({
    chain: 'bsc',
    address: '0x' + (i + 1000).toString(16).padStart(40, '0'),
    label: `W${i}`
  }));
  assert.equal(SM.sanitizeWallets(many).length, 120);

  assert.equal(SM.gmgnTokenUrl('sol', TOKEN_SOL), `https://gmgn.ai/sol/token/${TOKEN_SOL}`);
  assert.equal(SM.gmgnTokenUrl('bsc', TOKEN_EVM), `https://gmgn.ai/bsc/token/${TOKEN_EVM}`);
  assert.equal(SM.txExplorerUrl('bsc', '0xabc'), 'https://bscscan.com/tx/0xabc');
});

test('smart-money-core: parseWalletImport parses GMGN JSON export and text formats across EVM & Solana', () => {
  const WALLET_EVM_2 = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const WALLET_SOL_2 = 'So11111111111111111111111111111111111111112';

  // 1. Standard GMGN exported JSON array with trailing comma & emoji
  const gmgnJson = `[
    { "address": "${WALLET_SOL}", "name": "SmartWhale1", "emoji": "🚀" },
    { "address": "${WALLET_EVM}", "name": "BSC巨鲸", "emoji": "🐳" },
    { "address": "bad-addr", "name": "Bad" },
  ]`;
  const r1 = SM.parseWalletImport(gmgnJson, { defaultEvmChains: ['bsc', 'base'], defaultSound: 'cash' });
  assert.equal(r1.wallets.length, 3); // 1 SOL + 2 EVM chains (bsc, base)
  assert.equal(r1.solCount, 1);
  assert.equal(r1.evmCount, 2);
  assert.equal(r1.skippedInvalid, 1);
  assert.equal(r1.wallets[0].chain, 'sol');
  assert.equal(r1.wallets[0].label, '🚀 SmartWhale1');
  assert.equal(r1.wallets[0].sound, 'cash');
  assert.equal(r1.wallets[1].chain, 'bsc');
  assert.equal(r1.wallets[2].chain, 'base');

  // 2. Wrapped object format + none sound
  const wrappedJson = JSON.stringify({ wallets: [{ address: WALLET_EVM_2, remark: 'NoSound', sound: 'none' }] });
  const r2 = SM.parseWalletImport(wrappedJson, { defaultEvmChains: ['eth'] });
  assert.equal(r2.wallets.length, 1);
  assert.equal(r2.wallets[0].chain, 'eth');
  assert.equal(r2.wallets[0].sound, 'none');

  // 3. Mixed plain text lines (address:remark, address：remark, remark,address, space separated, duplicate)
  const textLines = [
    '# header comment',
    'address,name',
    `${WALLET_EVM}:榜一大哥`,
    `${WALLET_SOL}：SOL冲狗`,
    `大佬二号,${WALLET_EVM_2}`,
    `${WALLET_SOL_2} 包装SOL`,
    `${WALLET_EVM}:重复过滤`
  ].join('\n');
  const r3 = SM.parseWalletImport(textLines, { defaultEvmChains: ['bsc'] });
  assert.equal(r3.wallets.length, 4);
  assert.equal(r3.skippedDuplicate, 1);
  assert.equal(r3.wallets[0].label, '榜一大哥');
  assert.equal(r3.wallets[1].chain, 'sol');
  assert.equal(r3.wallets[1].label, 'SOL冲狗');
  assert.equal(r3.wallets[2].label, '大佬二号');
  assert.equal(r3.wallets[3].label, '包装SOL');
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

test('smart-money-core: blocks batch phishing airdrops, third-party spoofs, fee-on-transfer sends, and unsolicited Solana dusting', () => {
  const SCAMMER = '0x4444444444444444444444444444444444444444';
  const VICTIM_B = '0x5555555555555555555555555555555555555555';
  const SCAM_TOKEN = '0x6666666666666666666666666666666666666666';

  // 1. Third-party batch phishing airdrop (same pattern as 0xc204642c: 4 Transfer logs to 4 wallets, value 0)
  const batchAirdrop = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: SCAMMER, to: SCAM_TOKEN, value: '0x0', input: '0xc204642c' },
    receipt: {
      transactionHash: '0xairdrop1',
      status: '0x1',
      logs: [
        { address: SCAM_TOKEN, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(SCAMMER), SM.padAddressTopic(WALLET_EVM)], data: u256Hex(10n ** 9n) },
        { address: SCAM_TOKEN, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(SCAMMER), SM.padAddressTopic(VICTIM_B)], data: u256Hex(10n ** 9n) },
        { address: SCAM_TOKEN, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(SCAMMER), SM.padAddressTopic(ROUTER_EVM)], data: u256Hex(10n ** 9n) }
      ]
    }
  });
  assert.equal(batchAirdrop, null);

  // 2. Third-party spoofed fake dual-token transfer (address poisoning / no quote token spent)
  const fakeSpoof = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: SCAMMER, to: SCAM_TOKEN, value: '0x0', input: '0x12345678' },
    receipt: {
      transactionHash: '0xspoof2',
      status: '0x1',
      logs: [
        { address: SCAM_TOKEN, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(SCAMMER)], data: u256Hex(100n) },
        { address: SCAM_TOKEN, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(SCAMMER), SM.padAddressTopic(WALLET_EVM)], data: u256Hex(500n) }
      ]
    }
  });
  assert.equal(fakeSpoof, null);

  // 3. Self-initiated fee-on-transfer wallet send (2 Transfer logs, zero quote/native received, no DEX Swap log)
  const taxSend = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: WALLET_EVM, to: TOKEN_EVM, value: '0x0', input: '0xa9059cbb0000' },
    receipt: {
      transactionHash: '0xtaxsend3',
      status: '0x1',
      logs: [
        { address: TOKEN_EVM, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(VICTIM_B)], data: u256Hex(950n) },
        { address: TOKEN_EVM, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(SCAM_TOKEN)], data: u256Hex(50n) }
      ]
    }
  });
  assert.equal(taxSend, null);

  // 4. Legitimate DEX/Four.meme sell where Swap topic is emitted even without direct WBNB Withdrawal log
  const fourSaleTopic = '0x0a5575b3648bae2210cee56bf33254cc1ddfbc7bf637c0af2ac18b14fb1bae19';
  const dexSell = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: WALLET_EVM, to: ROUTER_EVM, value: '0x0', input: '0x18cbafe5' },
    receipt: {
      transactionHash: '0xdexsell4',
      status: '0x1',
      logs: [
        { address: TOKEN_EVM, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(ROUTER_EVM)], data: u256Hex(1000n) },
        { address: ROUTER_EVM, topics: [fourSaleTopic], data: '0x' }
      ]
    }
  });
  assert.equal(dexSell?.side, 'sell');

  // 5. Legitimate AA/limit-order buy initiated by relayer where watched wallet actually spent USDT >= 0.5
  const relayerBuy = SM.parseEvmReceiptSwap({
    chain: 'bsc',
    walletAddress: WALLET_EVM,
    tx: { from: SCAMMER, to: ROUTER_EVM, value: '0x0', input: '0x38ed1739' },
    receipt: {
      transactionHash: '0xaa5',
      status: '0x1',
      logs: [
        { address: USDT_BSC, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(WALLET_EVM), SM.padAddressTopic(ROUTER_EVM)], data: u256Hex(250n * 10n ** 18n) },
        { address: TOKEN_EVM, topics: [SM.TRANSFER_TOPIC, SM.padAddressTopic(ROUTER_EVM), SM.padAddressTopic(WALLET_EVM)], data: u256Hex(10000n * 10n ** 18n) }
      ]
    }
  });
  assert.equal(relayerBuy?.side, 'buy');
  assert.equal(relayerBuy?.quoteSymbol, 'USDT');

  // 6. Unsolicited Solana airdrop / dusting (wallet is NOT signer and spent no stablecoin)
  const solAirdrop = SM.parseSolanaTxSwap({
    walletAddress: WALLET_SOL,
    signature: 'sigAirdrop1',
    tx: {
      blockTime: 1796060000,
      transaction: {
        message: {
          accountKeys: [
            { pubkey: '11111111111111111111111111111111', signer: true },
            { pubkey: WALLET_SOL, signer: false }
          ]
        }
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 1_000_000_000],
        postBalances: [999_995_000, 1_000_000_000],
        preTokenBalances: [],
        postTokenBalances: [{ owner: WALLET_SOL, mint: TOKEN_SOL, uiTokenAmount: { uiAmountString: '1' } }]
      }
    }
  });
  assert.equal(solAirdrop, null);
});
