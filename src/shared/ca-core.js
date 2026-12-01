/* Contract address extraction and DexScreener token snapshot formatting. */
(function (root) {
  'use strict';

  const DEX_TO_GMGN_CHAIN = Object.freeze({
    solana: 'sol',
    bsc: 'bsc',
    ethereum: 'eth',
    base: 'base',
    arbitrum: 'arbitrum',
    tron: 'tron',
    hyperevm: 'hyperevm',
    robinhood: 'robinhood',
    elysium: 'elysium',
    monad: 'monad',
    xlayer: 'xlayer'
  });

  const CHAIN_LABELS = Object.freeze({
    solana: 'Solana',
    bsc: 'BSC',
    ethereum: 'Ethereum',
    base: 'Base',
    arbitrum: 'Arbitrum',
    tron: 'Tron',
    hyperevm: 'HyperEVM',
    robinhood: 'Robinhood',
    elysium: 'Elysium',
    monad: 'Monad',
    xlayer: 'X Layer'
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

  function isValidEvmAddress(text) {
    return /^0x[0-9a-fA-F]{40}$/.test(String(text || '').trim());
  }

  function isValidSolanaAddress(text) {
    const s = String(text || '').trim();
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && base58ByteLength(s) === 32;
  }

  const TOKEN_HOSTS_REQUIRE_TOKEN_SEG = new Set([
    'gmgn.ai',
    'birdeye.so',
    'ave.ai',
    'solscan.io',
    'etherscan.io',
    'bscscan.com',
    'basescan.org',
    'arbiscan.io'
  ]);

  const TOKEN_HOSTS_FLEXIBLE = new Set([
    'dexscreener.com',
    'pump.fun',
    'dextools.io',
    'defined.fi',
    'axiom.trade',
    'photon-sol.tinyastro.io',
    'bullx.io',
    'neo.bullx.io',
    'four.meme',
    'jup.ag',
    'raydium.io'
  ]);

  const REJECT_URL_PATH_RE = /\/(?:tx|txs|transaction|address|account|block|blocks|wallet|wallets|portfolio|watchlist)\//i;
  const SECRET_OR_JWT_RE = /(?:BEGIN [A-Z ]*KEY|Authorization:\s*Bearer\b|\beyJ[A-Za-z0-9_-]{10,}\.)/i;
  const NON_CA_HINT_RE = /(?:\b(?:tx|txid|hash|transaction|signature|sig|wallet|deposit|withdraw|mnemonic|seed|private\s*key|secret|password)\b|交易哈希|钱包地址|收款地址|充值地址|私钥|助记词)/i;

  function isLikelyRealEvmCa(addr) {
    const s = String(addr || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return false;
    const body = s.slice(2).toLowerCase();
    const zeroCount = (body.match(/0/g) || []).length;
    if (zeroCount >= 28) return false;
    if (/^(.)\1+$/.test(body)) return false;
    return true;
  }

  function isLikelyRealSolanaCa(token, { strictSnippet = false } = {}) {
    const s = String(token || '').trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
    if (base58ByteLength(s) !== 32) return false;
    if (/^[0-9a-fA-F]+$/.test(s)) return false;
    if (/^[0-9]+$/.test(s) || /^[a-z]+$/.test(s) || /^[A-Z]+$/.test(s)) return false;
    if (new Set(s).size < 3) return false;
    if (strictSnippet) {
      if (s.length < 40) return false;
      if (!(/[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s))) return false;
    }
    return true;
  }

  function extractFromKnownTokenUrl(rawUrl) {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }
    const host = url.hostname.replace(/^www\./i, '').toLowerCase();
    const pathname = url.pathname || '';
    if (REJECT_URL_PATH_RE.test(pathname)) return null;

    const needsTokenSeg = TOKEN_HOSTS_REQUIRE_TOKEN_SEG.has(host);
    const isFlexibleHost = TOKEN_HOSTS_FLEXIBLE.has(host);
    if (!needsTokenSeg && !isFlexibleHost) return null;
    if (needsTokenSeg && !/\/token\//i.test(pathname)) return null;

    const full = `${pathname}${url.search || ''}`;
    const evmMatches = full.match(/(?<![0-9a-fA-F])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g);
    if (evmMatches) {
      for (const candidate of evmMatches) {
        if (isLikelyRealEvmCa(candidate)) {
          return { chainHint: 'evm', address: candidate, source: 'url' };
        }
      }
    }

    const parts = full.split(/[/?#&=]+/).filter(Boolean);
    for (const part of parts) {
      const cleaned = part.replace(/^[a-z0-9]+_/i, '');
      for (const candidate of [part, cleaned]) {
        if (isLikelyRealSolanaCa(candidate, { strictSnippet: false })) {
          return { chainHint: 'solana', address: candidate, source: 'url' };
        }
      }
    }
    return null;
  }

  /**
   * Strictly extracts a likely token contract address for automatic clipboard monitoring.
   * Rejects prose, tx hashes, burn/null addresses, non-crypto URLs, UUIDs, file paths, and wallet/secret snippets.
   */
  function extractAutoClipboardCa(rawText) {
    const text = String(rawText || '').trim();
    if (!text || text.length < 32 || text.length > 480) return null;
    if (SECRET_OR_JWT_RE.test(text)) return null;

    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length > 5) return null;
    if (/^(?:[a-z]{2,12}\s+){11,}[a-z]{2,12}$/.test(text)) return null;

    // 1. Exact standalone CA (allowing only outer quotes/brackets/whitespace)
    const unwrapped = text.replace(/^[`"'“‘(\[<{\s]+|[`"'”’)\]}>.,;!?\s]+$/g, '');
    if (isLikelyRealEvmCa(unwrapped)) {
      return { chainHint: 'evm', address: unwrapped, source: 'exact' };
    }
    if (isLikelyRealSolanaCa(unwrapped, { strictSnippet: false })) {
      return { chainHint: 'solana', address: unwrapped, source: 'exact' };
    }

    // 2. Known crypto DEX / explorer / token URLs only
    const urls = text.match(/https?:\/\/[^\s<>"')\]}]+/gi) || [];
    for (const rawUrl of urls) {
      const found = extractFromKnownTokenUrl(rawUrl);
      if (found) return found;
    }

    // 3. Short CA-labeled callout snippet (strip ALL URLs & filesystem paths first)
    if (text.length > 200) return null;
    if (NON_CA_HINT_RE.test(text)) return null;

    const stripped = text
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/(?:^|\s)(?:\/|[A-Za-z]:\\)[^\s"'<>]+/g, ' ');

    const evmMatches = stripped.match(/(?<![0-9a-fA-F])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g);
    if (evmMatches) {
      for (const candidate of evmMatches) {
        if (isLikelyRealEvmCa(candidate)) {
          return { chainHint: 'evm', address: candidate, source: 'snippet' };
        }
      }
    }

    const tokens = stripped.split(/[\s()\[\]{}<>,"'`“”‘’:：;；!！?？]+/).filter(Boolean);
    for (const token of tokens) {
      if (isLikelyRealSolanaCa(token, { strictSnippet: true })) {
        return { chainHint: 'solana', address: token, source: 'snippet' };
      }
    }

    return null;
  }

  function extractContractAddress(rawText) {
    const text = String(rawText || '').trim();
    if (!text || text.length > 4096) return null;

    if (isValidEvmAddress(text)) return { chainHint: 'evm', address: text };
    if (isValidSolanaAddress(text)) return { chainHint: 'solana', address: text };

    // Extract from common GMGN / DexScreener / Pump.fun / Explorer URLs or pasted lines.
    const evmMatches = text.match(/0x[0-9a-fA-F]{40}/g);
    if (evmMatches && evmMatches.length) {
      return { chainHint: 'evm', address: evmMatches[0] };
    }

    const tokens = text.split(/[^1-9A-HJ-NP-Za-km-z]+/).filter(Boolean);
    for (const token of tokens) {
      if (isValidSolanaAddress(token)) {
        return { chainHint: 'solana', address: token };
      }
    }

    return null;
  }

  function sameAddress(a, b) {
    const left = String(a || '').trim();
    const right = String(b || '').trim();
    if (!left || !right) return false;
    if (left.startsWith('0x') && right.startsWith('0x')) {
      return left.toLowerCase() === right.toLowerCase();
    }
    return left === right;
  }

  function selectBestPair(pairs, address) {
    if (!Array.isArray(pairs) || !pairs.length) return null;
    const baseMatches = address
      ? pairs.filter(pair => sameAddress(pair?.baseToken?.address, address))
      : [];
    const pool = baseMatches.length ? baseMatches : pairs;
    return [...pool].sort((a, b) => {
      const liqDiff = (Number(b?.liquidity?.usd) || 0) - (Number(a?.liquidity?.usd) || 0);
      if (liqDiff !== 0) return liqDiff;
      return (Number(b?.volume?.h24) || 0) - (Number(a?.volume?.h24) || 0);
    })[0] || null;
  }

  function formatCompactUsd(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '-';
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${n.toFixed(0)}`;
  }

  function formatUsdPrice(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '-';
    if (n >= 100) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    if (n >= 1) return `$${n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`;
    if (n >= 0.0001) return `$${n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
    return `$${n.toPrecision(4)}`;
  }

  function formatChangePct(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return {
      value: n,
      text: `${n > 0 ? '+' : ''}${n.toFixed(2)}%`
    };
  }

  function gmgnTokenUrl(chainId, address) {
    const gmgnChain = DEX_TO_GMGN_CHAIN[String(chainId || '').toLowerCase()] || 'sol';
    return `https://gmgn.ai/${encodeURIComponent(gmgnChain)}/token/${encodeURIComponent(address)}`;
  }

  function formatCaSnapshot(pair, requestedAddress) {
    if (!pair || typeof pair !== 'object') return null;
    const chainId = String(pair.chainId || '').toLowerCase();
    const address = String(pair.baseToken?.address || requestedAddress || '').trim();
    if (!address) return null;

    const dexUrl = typeof pair.url === 'string' && pair.url.startsWith('https://')
      ? pair.url
      : `https://dexscreener.com/${encodeURIComponent(chainId || 'solana')}/${encodeURIComponent(address)}`;

    const marketCapRaw = Number(pair.marketCap) || Number(pair.fdv) || 0;
    return {
      address,
      symbol: String(pair.baseToken?.symbol || 'UNKNOWN').slice(0, 32),
      name: String(pair.baseToken?.name || '').slice(0, 64),
      chainId,
      chainLabel: CHAIN_LABELS[chainId] || (chainId ? chainId.toUpperCase() : 'UNKNOWN'),
      dexId: String(pair.dexId || '').slice(0, 32),
      priceUsd: Number(pair.priceUsd) || null,
      priceText: formatUsdPrice(pair.priceUsd),
      change5m: formatChangePct(pair.priceChange?.m5),
      change1h: formatChangePct(pair.priceChange?.h1),
      change24h: formatChangePct(pair.priceChange?.h24),
      marketCapUsd: marketCapRaw || null,
      marketCapText: formatCompactUsd(marketCapRaw),
      liquidityUsd: Number(pair.liquidity?.usd) || null,
      liquidityText: formatCompactUsd(pair.liquidity?.usd),
      volume24hUsd: Number(pair.volume?.h24) || null,
      volume24hText: formatCompactUsd(pair.volume?.h24),
      gmgnUrl: gmgnTokenUrl(chainId, address),
      dexScreenerUrl: dexUrl,
      fetchedAt: Date.now()
    };
  }

  const api = {
    DEX_TO_GMGN_CHAIN,
    CHAIN_LABELS,
    isValidEvmAddress,
    isValidSolanaAddress,
    sameAddress,
    extractContractAddress,
    extractAutoClipboardCa,
    selectBestPair,
    formatCompactUsd,
    formatUsdPrice,
    gmgnTokenUrl,
    formatCaSnapshot
  };

  root.DafeiyuCa = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
