/* Shared EVM & Solana smart money wallet definitions, swap receipt parsers, and GMGN deep links. */
(function (root) {
  'use strict';

  const CHAINS = Object.freeze({
    bsc: Object.freeze({
      id: 'bsc',
      name: 'BSC',
      type: 'evm',
      nativeSymbol: 'BNB',
      nativeDecimals: 18,
      gmgn: 'bsc',
      explorerTx: 'https://bscscan.com/tx/',
      wsUrls: Object.freeze(['wss://bsc-rpc.publicnode.com']),
      httpUrls: Object.freeze(['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.binance.org', 'https://bsc-dataseed1.defibit.io'])
    }),
    sol: Object.freeze({
      id: 'sol',
      name: 'Solana',
      type: 'solana',
      nativeSymbol: 'SOL',
      nativeDecimals: 9,
      gmgn: 'sol',
      explorerTx: 'https://solscan.io/tx/',
      wsUrls: Object.freeze(['wss://api.mainnet-beta.solana.com', 'wss://solana-rpc.publicnode.com']),
      httpUrls: Object.freeze(['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'])
    }),
    eth: Object.freeze({
      id: 'eth',
      name: 'Ethereum',
      type: 'evm',
      nativeSymbol: 'ETH',
      nativeDecimals: 18,
      gmgn: 'eth',
      explorerTx: 'https://etherscan.io/tx/',
      wsUrls: Object.freeze(['wss://ethereum-rpc.publicnode.com', 'wss://eth.drpc.org']),
      httpUrls: Object.freeze(['https://ethereum-rpc.publicnode.com'])
    }),
    base: Object.freeze({
      id: 'base',
      name: 'Base',
      type: 'evm',
      nativeSymbol: 'ETH',
      nativeDecimals: 18,
      gmgn: 'base',
      explorerTx: 'https://basescan.org/tx/',
      wsUrls: Object.freeze(['wss://base-rpc.publicnode.com', 'wss://base.drpc.org']),
      httpUrls: Object.freeze(['https://base-rpc.publicnode.com', 'https://mainnet.base.org'])
    }),
    arbitrum: Object.freeze({
      id: 'arbitrum',
      name: 'Arbitrum',
      type: 'evm',
      nativeSymbol: 'ETH',
      nativeDecimals: 18,
      gmgn: 'arbitrum',
      explorerTx: 'https://arbiscan.io/tx/',
      wsUrls: Object.freeze(['wss://arbitrum-one-rpc.publicnode.com', 'wss://arbitrum.drpc.org']),
      httpUrls: Object.freeze(['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'])
    })
  });

  const PRESET_COLORS = Object.freeze([
    '#e11d48', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#181c24'
  ]);

  const MAX_WALLETS = 1000;
  const EVM_CHAIN_IDS = Object.freeze(['bsc', 'eth', 'base', 'arbitrum']);
  const VALID_WALLET_SOUNDS = Object.freeze(new Set([
    'chime', 'crystal', 'coin', 'radar', 'bubble', 'marimba', 'pulse', 'siren',
    'bell', 'cash', 'harp', 'arcade', 'laser', 'sonar', 'woodblock', 'piano',
    'whistle', 'gong', 'drop', 'fanfare', 'none'
  ]));

  const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const WITHDRAWAL_TOPIC = '0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65';
  const DEPOSIT_TOPIC = '0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c';
  const MIN_NATIVE_WEI = 100000000000000n; // 0.0001 native BNB/ETH

  const DEX_SWAP_TOPICS = Object.freeze(new Set([
    '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822', // Uniswap/Pancake V2 Swap
    '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67', // Uniswap V3 Swap
    '0x19b47279256b2a23a1665c810c8d55a1758940ee09377d4f8d26497a3577dc83', // PancakeSwap V3 Swap
    '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', // Uniswap V4 Swap
    '0x7db52723a3b2cdd6164364b3b766e65e540d7be48ffa89582956d8eaebe62942', // Four.meme TokenPurchase
    '0x0a5575b3648bae2210cee56bf33254cc1ddfbc7bf637c0af2ac18b14fb1bae19', // Four.meme TokenSale
    '0x2170c741c41531aec20e7c107c24eecfdd15e69c9bb0a8dd37b1840b9e0b207b', // Balancer V2 Swap
    '0x8b3e96f2b889fa771c53c981b40daf005f63f637f1869f707052d15a3dd97140', // Curve TokenExchange
    '0xd013ca23e77a65003c2c659c5442c00c805371b7fc1ebd4c206c41d1536bd90b'  // Curve TokenExchangeUnderlying
  ]));

  const QUOTE_TOKENS = Object.freeze({
    bsc: Object.freeze({
      '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': { symbol: 'BNB', decimals: 18, isWrappedNative: true },
      '0x55d398326f99059ff775485246999027b3197955': { symbol: 'USDT', decimals: 18, isWrappedNative: false },
      '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': { symbol: 'USDC', decimals: 18, isWrappedNative: false },
      '0xe9e7cea3dedca5984780bafc599bd69add087d56': { symbol: 'BUSD', decimals: 18, isWrappedNative: false },
      '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d': { symbol: 'USD1', decimals: 18, isWrappedNative: false },
      '0xc5f0f7b66764f6ec8c8dff7ba683102295e16409': { symbol: 'FDUSD', decimals: 18, isWrappedNative: false }
    }),
    eth: Object.freeze({
      '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': { symbol: 'ETH', decimals: 18, isWrappedNative: true },
      '0xdac17f958d2ee523a2206206994597c13d831ec7': { symbol: 'USDT', decimals: 6, isWrappedNative: false },
      '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': { symbol: 'USDC', decimals: 6, isWrappedNative: false },
      '0x6b175474e89094c44da98b954eedeac495271d0f': { symbol: 'DAI', decimals: 18, isWrappedNative: false }
    }),
    base: Object.freeze({
      '0x4200000000000000000000000000000000000006': { symbol: 'ETH', decimals: 18, isWrappedNative: true },
      '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': { symbol: 'USDC', decimals: 6, isWrappedNative: false },
      '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca': { symbol: 'USDbC', decimals: 6, isWrappedNative: false },
      '0x50c5725949a6f0c72e6c4a641f24049a917db0cb': { symbol: 'DAI', decimals: 18, isWrappedNative: false }
    }),
    arbitrum: Object.freeze({
      '0x82af49447d8a07e3bd95bd0d56f35241523fbab1': { symbol: 'ETH', decimals: 18, isWrappedNative: true },
      '0xaf88d065e77c8cc2239327c5edb3a432268e5831': { symbol: 'USDC', decimals: 6, isWrappedNative: false },
      '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8': { symbol: 'USDC.e', decimals: 6, isWrappedNative: false },
      '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': { symbol: 'USDT', decimals: 6, isWrappedNative: false }
    }),
    sol: Object.freeze({
      So11111111111111111111111111111111111111112: { symbol: 'SOL', decimals: 9, isWrappedNative: true },
      EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: 'USDC', decimals: 6, isWrappedNative: false },
      Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: 'USDT', decimals: 6, isWrappedNative: false },
      USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB: { symbol: 'USD1', decimals: 6, isWrappedNative: false }
    })
  });

  const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

  function base58ByteLength(address) {
    let n = 0n;
    for (const ch of address) {
      const idx = BASE58_ALPHABET.indexOf(ch);
      if (idx === -1) return -1;
      n = n * 58n + BigInt(idx);
    }
    let bytes = 0;
    while (n > 0n) {
      n >>= 8n;
      bytes++;
    }
    const leadingOnes = (address.match(/^1*/) || [''])[0].length;
    return bytes + leadingOnes;
  }

  function isValidAddress(chain, address) {
    const info = CHAINS[chain];
    const s = String(address || '').trim();
    if (!info || !s) return false;
    if (info.type === 'solana') {
      return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && base58ByteLength(s) === 32;
    }
    return /^0x[0-9a-fA-F]{40}$/.test(s);
  }

  function canonicalAddress(chain, address) {
    const s = String(address || '').trim();
    if (!s) return '';
    return CHAINS[chain]?.type === 'solana' ? s : s.toLowerCase();
  }

  function shortAddress(address) {
    const s = String(address || '').trim();
    if (s.length <= 12) return s;
    return `${s.slice(0, 6)}...${s.slice(-4)}`;
  }

  function padAddressTopic(evmAddress) {
    const canon = canonicalAddress('bsc', evmAddress);
    if (!/^0x[0-9a-f]{40}$/.test(canon)) return '';
    return `0x${canon.slice(2).padStart(64, '0')}`;
  }

  function topicToAddress(topic) {
    const s = String(topic || '').trim().toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(s)) return '';
    return `0x${s.slice(26)}`;
  }

  function sanitizeColor(color, fallback = PRESET_COLORS[0]) {
    const s = String(color || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    return fallback;
  }

  function sanitizeWalletSound(sound) {
    const s = String(sound || '').trim().toLowerCase();
    if (!s || !VALID_WALLET_SOUNDS.has(s)) return '';
    return s;
  }

  function sanitizeWallet(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const chain = String(raw.chain || '').trim().toLowerCase();
    if (!CHAINS[chain]) return null;
    const address = canonicalAddress(chain, raw.address);
    if (!isValidAddress(chain, address)) return null;
    const rawLabel = String(raw.label || '').trim().slice(0, 32);
    const label = rawLabel || shortAddress(address);
    const color = sanitizeColor(raw.color, PRESET_COLORS[0]);
    const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
    const sound = sanitizeWalletSound(raw.sound);
    const id = typeof raw.id === 'string' && /^[A-Za-z0-9:_-]{3,90}$/.test(raw.id)
      ? raw.id
      : `sm-${chain}-${address}`;
    return { id, chain, address, label, color, enabled, sound };
  }

  function sanitizeWallets(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of list) {
      const w = sanitizeWallet(raw);
      if (!w) continue;
      const key = `${w.chain}:${w.address}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(w);
      if (out.length >= MAX_WALLETS) break;
    }
    return out;
  }

  function normalizeChainAlias(rawChain) {
    const s = String(rawChain || '').trim().toLowerCase();
    if (!s) return '';
    if (s === 'bsc' || s === 'bnb' || s === 'binance') return 'bsc';
    if (s === 'eth' || s === 'ethereum') return 'eth';
    if (s === 'base') return 'base';
    if (s === 'arb' || s === 'arbitrum' || s === 'arbitrum-one') return 'arbitrum';
    if (s === 'sol' || s === 'solana') return 'sol';
    return '';
  }

  function stripQuotes(str) {
    const s = String(str || '').trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1).trim();
    }
    return s;
  }

  function parseWalletImport(rawText, options = {}) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      return { wallets: [], skippedInvalid: 0, skippedDuplicate: 0, evmCount: 0, solCount: 0 };
    }

    const evmChainsRaw = Array.isArray(options.defaultEvmChains)
      ? options.defaultEvmChains.map(c => normalizeChainAlias(c)).filter(c => EVM_CHAIN_IDS.includes(c))
      : [];
    const defaultEvmChains = evmChainsRaw.length ? [...new Set(evmChainsRaw)] : ['bsc'];
    const defaultSound = sanitizeWalletSound(options.defaultSound);
    const colorMode = options.colorMode === 'fixed' ? 'fixed' : 'auto';
    const fixedColor = sanitizeColor(options.color, PRESET_COLORS[0]);

    const rawEntries = [];
    let skippedInvalid = 0;
    let jsonParsed = false;

    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      let data = null;
      try {
        data = JSON.parse(trimmed);
        jsonParsed = true;
      } catch {
        try {
          data = JSON.parse(trimmed.replace(/,\s*([}\]])/g, '$1'));
          jsonParsed = true;
        } catch {
          jsonParsed = false;
        }
      }

      if (jsonParsed && data && typeof data === 'object') {
        let arr = null;
        if (Array.isArray(data)) arr = data;
        else if (Array.isArray(data.wallets)) arr = data.wallets;
        else if (Array.isArray(data.data)) arr = data.data;
        else if (Array.isArray(data.list)) arr = data.list;
        else if (Array.isArray(data.items)) arr = data.items;
        else if (data.address || data.trackedWalletAddress || data.walletAddress || data.wallet) arr = [data];

        if (arr) {
          for (const entry of arr) {
            if (typeof entry === 'string') {
              rawEntries.push({ addr: entry.trim(), label: '', chain: '', color: '', sound: '', enabled: true });
              continue;
            }
            if (!entry || typeof entry !== 'object') {
              skippedInvalid++;
              continue;
            }
            const addr = String(entry.address || entry.trackedWalletAddress || entry.walletAddress || entry.wallet || '').trim();
            const emoji = typeof entry.emoji === 'string' ? entry.emoji.trim() : '';
            const baseName = String(entry.name || entry.label || entry.remark || entry.alias || entry.note || '').trim();
            const label = emoji && baseName && !baseName.startsWith(emoji)
              ? `${emoji} ${baseName}`
              : (baseName || emoji);
            const explicitChain = normalizeChainAlias(entry.chain || entry.network || '');
            rawEntries.push({
              addr,
              label,
              chain: explicitChain,
              color: entry.color,
              sound: entry.sound,
              enabled: entry.enabled
            });
          }
        }
      }
    }

    if (!jsonParsed) {
      const lines = trimmed.split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('//')) continue;
        if (/^(address|wallet|chain)\s*[,;\t]/i.test(line)) continue;

        let addr = '';
        let label = '';
        let explicitChain = '';

        // Handle explicit chain prefixes like bsc:0x...,Name or sol:Addr:Name
        const parts = line
          .split(/[:：\t,;]+/)
          .map(stripQuotes)
          .filter(Boolean);

        if (parts.length >= 2 && normalizeChainAlias(parts[0]) && (isValidAddress('bsc', parts[1]) || isValidAddress('sol', parts[1]))) {
          explicitChain = normalizeChainAlias(parts[0]);
          addr = parts[1];
          label = parts.slice(2).join(' ').trim();
        } else if (parts.length >= 2) {
          const addrIdx = parts.findIndex(p => isValidAddress('bsc', p) || isValidAddress('sol', p));
          if (addrIdx !== -1) {
            addr = parts[addrIdx];
            label = parts.filter((_, idx) => idx !== addrIdx).join(' ').trim();
          }
        }

        if (!addr) {
          const tokens = line.split(/\s+/).map(stripQuotes).filter(Boolean);
          const addrIdx = tokens.findIndex(t => isValidAddress('bsc', t) || isValidAddress('sol', t));
          if (addrIdx !== -1) {
            addr = tokens[addrIdx];
            label = tokens.filter((_, idx) => idx !== addrIdx).join(' ').trim();
          }
        }

        if (!addr) {
          skippedInvalid++;
          continue;
        }
        rawEntries.push({ addr, label, chain: explicitChain, color: '', sound: '', enabled: true });
      }
    }

    const seen = new Set();
    const wallets = [];
    let skippedDuplicate = 0;
    let evmCount = 0;
    let solCount = 0;
    let colorIndex = 0;

    for (const item of rawEntries) {
      let targetChains = null;
      if (isValidAddress('sol', item.addr)) {
        targetChains = ['sol'];
      } else if (isValidAddress('bsc', item.addr)) {
        targetChains = item.chain && CHAINS[item.chain]?.type === 'evm'
          ? [item.chain]
          : defaultEvmChains;
      } else {
        skippedInvalid++;
        continue;
      }

      const validEntryColor = item.color && /^#[0-9a-fA-F]{6}$/.test(String(item.color).trim())
        ? sanitizeColor(item.color)
        : '';
      const chosenColor = validEntryColor || (colorMode === 'fixed' ? fixedColor : PRESET_COLORS[colorIndex++ % PRESET_COLORS.length]);
      const chosenSound = sanitizeWalletSound(item.sound) || defaultSound;

      for (const chain of targetChains) {
        const canon = canonicalAddress(chain, item.addr);
        const key = `${chain}:${canon}`;
        if (seen.has(key)) {
          skippedDuplicate++;
          continue;
        }
        seen.add(key);
        const w = sanitizeWallet({
          chain,
          address: canon,
          label: item.label,
          color: chosenColor,
          enabled: item.enabled,
          sound: chosenSound
        });
        if (!w) continue;
        wallets.push(w);
        if (CHAINS[chain].type === 'solana') solCount++;
        else evmCount++;
        if (wallets.length >= MAX_WALLETS) break;
      }
      if (wallets.length >= MAX_WALLETS) break;
    }

    return { wallets, skippedInvalid, skippedDuplicate, evmCount, solCount };
  }

  function gmgnTokenUrl(chain, tokenAddress) {
    const gmgnChain = CHAINS[chain]?.gmgn || chain;
    return `https://gmgn.ai/${encodeURIComponent(gmgnChain)}/token/${encodeURIComponent(String(tokenAddress || '').trim())}`;
  }

  function txExplorerUrl(chain, txHash) {
    const base = CHAINS[chain]?.explorerTx || '';
    const hash = String(txHash || '').trim();
    if (!base || !hash) return '';
    return `${base}${encodeURIComponent(hash)}`;
  }

  function formatTokenAmount(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
    if (n >= 1) return n.toFixed(n >= 100 ? 1 : 3).replace(/\.?0+$/, '');
    if (n >= 0.0001) return n.toFixed(4).replace(/\.?0+$/, '');
    return n.toExponential(2);
  }

  function formatBigUnits(rawBigInt, decimals = 18) {
    const abs = rawBigInt < 0n ? -rawBigInt : rawBigInt;
    if (abs === 0n) return 0;
    const d = Math.max(0, Math.min(36, Math.trunc(Number(decimals) || 0)));
    if (d === 0) return Number(abs);
    const str = abs.toString().padStart(d + 1, '0');
    const whole = str.slice(0, -d);
    const frac = str.slice(-d).slice(0, 8);
    return Number(`${whole}.${frac}`);
  }

  function parseBigHex(hex) {
    if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]*$/.test(hex)) return 0n;
    if (hex === '0x') return 0n;
    return BigInt(hex);
  }

  function isMeaningfulQuote(quoteMeta, amount) {
    const threshold = quoteMeta?.isWrappedNative ? 0.0001 : 0.5;
    return Number.isFinite(amount) && amount >= threshold;
  }

  /**
   * Parses an EVM transaction + receipt to detect a smart-money token swap (buy or sell).
   * Blocks failed receipts, plain transfers, third-party phishing airdrops, and dusting spoofs.
   */
  function parseEvmReceiptSwap({ chain, walletAddress, tx, receipt }) {
    const chainInfo = CHAINS[chain];
    if (!chainInfo || chainInfo.type !== 'evm') return null;
    if (!tx || typeof tx !== 'object') return null;
    if (!receipt || receipt.status === '0x0' || !Array.isArray(receipt.logs) || !receipt.logs.length) {
      return null;
    }
    const wallet = canonicalAddress(chain, walletAddress);
    if (!isValidAddress(chain, wallet)) return null;

    const deltas = new Map();
    const quoteMap = QUOTE_TOKENS[chain] || {};
    let transferLogCount = 0;
    let hasDexSwapLog = false;
    let wrappedWithdrawalDirect = 0n;
    let wrappedWithdrawalRouter = 0n;

    for (const log of receipt.logs) {
      const topics = Array.isArray(log?.topics) ? log.topics : [];
      const topic0 = String(topics[0] || '').toLowerCase();
      if (DEX_SWAP_TOPICS.has(topic0)) {
        hasDexSwapLog = true;
      }
      const tokenAddr = String(log?.address || '').toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(tokenAddr)) continue;

      if (topic0 === TRANSFER_TOPIC && topics.length >= 3) {
        transferLogCount++;
        const from = topicToAddress(topics[1]);
        const to = topicToAddress(topics[2]);
        const val = parseBigHex(log.data);
        if (val <= 0n) continue;
        if (from === wallet && to !== wallet) {
          deltas.set(tokenAddr, (deltas.get(tokenAddr) || 0n) - val);
        } else if (to === wallet && from !== wallet) {
          deltas.set(tokenAddr, (deltas.get(tokenAddr) || 0n) + val);
        }
      } else if (topic0 === WITHDRAWAL_TOPIC && quoteMap[tokenAddr]?.isWrappedNative) {
        const val = parseBigHex(log.data);
        if (val > 0n) {
          const src = topicToAddress(topics[1]);
          if (src === wallet) wrappedWithdrawalDirect += val;
          else wrappedWithdrawalRouter += val;
        }
      }
    }

    const txFrom = String(tx.from || '').toLowerCase();
    const txTo = String(tx.to || '').toLowerCase();
    const txInput = String(tx.input || '').toLowerCase();
    const isInitiator = txFrom === wallet;
    const nativeOut = isInitiator ? parseBigHex(tx.value || '0x0') : 0n;
    const nativeIn = wrappedWithdrawalDirect > 0n
      ? wrappedWithdrawalDirect
      : (isInitiator ? wrappedWithdrawalRouter : 0n);

    // Filter out plain ERC-20 transfer(address,uint256)
    if (
      txInput.startsWith('0xa9059cbb') &&
      transferLogCount === 1 &&
      nativeOut === 0n &&
      deltas.size === 1 &&
      deltas.has(txTo)
    ) {
      return null;
    }

    const nonQuote = [];
    const quoteFlows = [];
    for (const [tokenAddr, delta] of deltas.entries()) {
      if (delta === 0n) continue;
      const q = quoteMap[tokenAddr];
      if (q) {
        quoteFlows.push({ tokenAddr, delta, ...q });
      } else {
        nonQuote.push({ tokenAddr, delta });
      }
    }

    if (!nonQuote.length) return null;

    const quoteSpent = quoteFlows
      .filter(q => q.delta < 0n && isMeaningfulQuote(q, formatBigUnits(-q.delta, q.decimals)))
      .sort((a, b) => (a.delta < b.delta ? -1 : 1));
    const quoteReceived = quoteFlows
      .filter(q => q.delta > 0n && isMeaningfulQuote(q, formatBigUnits(q.delta, q.decimals)))
      .sort((a, b) => (b.delta > a.delta ? 1 : -1));
    const buys = nonQuote.filter(t => t.delta > 0n).sort((a, b) => (b.delta > a.delta ? 1 : -1));
    const sells = nonQuote.filter(t => t.delta < 0n).sort((a, b) => (a.delta < b.delta ? -1 : 1));

    const canVerifyBuy = buys.length > 0 && (
      isInitiator
        ? (quoteSpent.length > 0 || nativeOut >= MIN_NATIVE_WEI || (sells.length > 0 && hasDexSwapLog && txTo !== buys[0].tokenAddr))
        : quoteSpent.length > 0
    );
    const canVerifySell = sells.length > 0 && (
      isInitiator
        ? (quoteReceived.length > 0 || nativeIn >= MIN_NATIVE_WEI || (hasDexSwapLog && txTo !== sells[0].tokenAddr))
        : quoteReceived.length > 0
    );

    let side = '';
    let primary = null;
    let quoteSymbol = chainInfo.nativeSymbol;
    let quoteAmount = 0;

    if (canVerifyBuy) {
      side = 'buy';
      primary = buys[0];
      if (quoteSpent.length) {
        const q = quoteSpent[0];
        quoteSymbol = q.symbol;
        quoteAmount = formatBigUnits(-q.delta, q.decimals);
      } else if (nativeOut >= MIN_NATIVE_WEI) {
        quoteSymbol = chainInfo.nativeSymbol;
        quoteAmount = formatBigUnits(nativeOut, chainInfo.nativeDecimals);
      }
    } else if (canVerifySell) {
      side = 'sell';
      primary = sells[0];
      if (quoteReceived.length) {
        const q = quoteReceived[0];
        quoteSymbol = q.symbol;
        quoteAmount = formatBigUnits(q.delta, q.decimals);
      } else if (nativeIn >= MIN_NATIVE_WEI) {
        quoteSymbol = chainInfo.nativeSymbol;
        quoteAmount = formatBigUnits(nativeIn, chainInfo.nativeDecimals);
      }
    } else {
      return null;
    }

    return {
      chain,
      side,
      walletAddress: wallet,
      tokenAddress: primary.tokenAddr,
      rawTokenAmount: (primary.delta < 0n ? -primary.delta : primary.delta).toString(),
      quoteSymbol,
      quoteAmount,
      txHash: String(receipt.transactionHash || tx.hash || '').trim(),
      blockNumber: parseInt(receipt.blockNumber || '0x0', 16) || 0
    };
  }

  function extractSolanaAccountKeys(tx) {
    const rawKeys = tx?.transaction?.message?.accountKeys || [];
    return rawKeys.map(k => (typeof k === 'string' ? k : String(k?.pubkey || ''))).filter(Boolean);
  }

  function sumSolanaOwnerMintBalances(entries, owner) {
    const map = new Map();
    if (!Array.isArray(entries)) return map;
    for (const row of entries) {
      if (row?.owner !== owner || !row?.mint) continue;
      const ui = row.uiTokenAmount;
      let val = 0;
      if (ui?.uiAmountString != null) val = Number(ui.uiAmountString);
      else if (typeof ui?.uiAmount === 'number') val = ui.uiAmount;
      else if (ui?.amount != null && Number.isFinite(ui?.decimals)) {
        val = Number(ui.amount) / Math.pow(10, ui.decimals);
      }
      if (!Number.isFinite(val)) val = 0;
      map.set(row.mint, (map.get(row.mint) || 0) + val);
    }
    return map;
  }

  /**
   * Parses a Solana jsonParsed transaction to detect a smart-money token swap (buy or sell).
   */
  function parseSolanaTxSwap({ walletAddress, tx, signature }) {
    if (!tx?.meta || tx.meta.err) return null;
    const wallet = canonicalAddress('sol', walletAddress);
    if (!isValidAddress('sol', wallet)) return null;

    const rawKeys = tx?.transaction?.message?.accountKeys || [];
    const keys = extractSolanaAccountKeys(tx);
    const idx = keys.indexOf(wallet);
    const keyEntry = idx !== -1 ? rawKeys[idx] : null;
    const isSigner = idx !== -1 && (
      typeof keyEntry === 'object' && keyEntry !== null && typeof keyEntry.signer === 'boolean'
        ? keyEntry.signer
        : idx === 0
    );
    let solDelta = 0;
    if (idx !== -1 && Array.isArray(tx.meta.preBalances) && Array.isArray(tx.meta.postBalances)) {
      const pre = Number(tx.meta.preBalances[idx] || 0);
      const post = Number(tx.meta.postBalances[idx] || 0);
      const fee = idx === 0 ? Number(tx.meta.fee || 0) : 0;
      solDelta = (post - pre + fee) / 1e9;
    }

    const preTokens = sumSolanaOwnerMintBalances(tx.meta.preTokenBalances, wallet);
    const postTokens = sumSolanaOwnerMintBalances(tx.meta.postTokenBalances, wallet);
    const allMints = new Set([...preTokens.keys(), ...postTokens.keys()]);
    const solQuoteMap = QUOTE_TOKENS.sol;

    let wsolDelta = 0;
    const stableQuotes = [];
    const nonQuote = [];

    for (const mint of allMints) {
      const delta = (postTokens.get(mint) || 0) - (preTokens.get(mint) || 0);
      if (Math.abs(delta) <= 1e-12) continue;
      const q = solQuoteMap[mint];
      if (q?.isWrappedNative) {
        wsolDelta += delta;
      } else if (q) {
        stableQuotes.push({ mint, symbol: q.symbol, delta });
      } else {
        nonQuote.push({ mint, delta });
      }
    }

    if (!nonQuote.length) return null;

    const totalSolDelta = solDelta + wsolDelta;
    const buys = nonQuote.filter(t => t.delta > 0).sort((a, b) => b.delta - a.delta);
    const sells = nonQuote.filter(t => t.delta < 0).sort((a, b) => a.delta - b.delta);
    const spentStables = stableQuotes.filter(q => q.delta <= -0.5).sort((a, b) => a.delta - b.delta);
    const gainedStables = stableQuotes.filter(q => q.delta >= 0.5).sort((a, b) => b.delta - a.delta);

    const canBuy = buys.length > 0 && (isSigner ? (totalSolDelta <= -0.001 || spentStables.length > 0) : spentStables.length > 0);
    const canSell = sells.length > 0 && (isSigner ? (totalSolDelta >= 0.001 || gainedStables.length > 0) : gainedStables.length > 0);

    let side = '';
    let primary = null;
    let quoteSymbol = 'SOL';
    let quoteAmount = 0;

    if (canBuy) {
      side = 'buy';
      primary = buys[0];
      if (spentStables.length && Math.abs(totalSolDelta) < 0.02) {
        quoteSymbol = spentStables[0].symbol;
        quoteAmount = Math.abs(spentStables[0].delta);
      } else if (totalSolDelta < 0) {
        quoteSymbol = 'SOL';
        quoteAmount = Math.abs(totalSolDelta);
      } else if (spentStables.length) {
        quoteSymbol = spentStables[0].symbol;
        quoteAmount = Math.abs(spentStables[0].delta);
      }
    } else if (canSell) {
      side = 'sell';
      primary = sells[0];
      if (gainedStables.length && Math.abs(totalSolDelta) < 0.02) {
        quoteSymbol = gainedStables[0].symbol;
        quoteAmount = gainedStables[0].delta;
      } else if (totalSolDelta > 0) {
        quoteSymbol = 'SOL';
        quoteAmount = totalSolDelta;
      } else if (gainedStables.length) {
        quoteSymbol = gainedStables[0].symbol;
        quoteAmount = gainedStables[0].delta;
      }
    } else {
      return null;
    }

    const txSig = String(signature || tx?.transaction?.signatures?.[0] || '').trim();
    return {
      chain: 'sol',
      side,
      walletAddress: wallet,
      tokenAddress: primary.mint,
      tokenAmount: Math.abs(primary.delta),
      quoteSymbol,
      quoteAmount,
      txHash: txSig,
      timestampMs: Number.isFinite(tx.blockTime) && tx.blockTime > 0 ? tx.blockTime * 1000 : Date.now()
    };
  }

  const api = {
    CHAINS,
    PRESET_COLORS,
    MAX_WALLETS,
    EVM_CHAIN_IDS,
    VALID_WALLET_SOUNDS,
    TRANSFER_TOPIC,
    WITHDRAWAL_TOPIC,
    DEPOSIT_TOPIC,
    DEX_SWAP_TOPICS,
    QUOTE_TOKENS,
    isValidAddress,
    canonicalAddress,
    shortAddress,
    padAddressTopic,
    topicToAddress,
    sanitizeColor,
    sanitizeWalletSound,
    sanitizeWallet,
    sanitizeWallets,
    normalizeChainAlias,
    parseWalletImport,
    gmgnTokenUrl,
    txExplorerUrl,
    formatTokenAmount,
    formatBigUnits,
    parseEvmReceiptSwap,
    parseSolanaTxSwap
  };

  root.DafeiyuSmartMoney = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
