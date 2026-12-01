/* On-demand Contract Address (CA) lookup via DexScreener public API + on-chain launchpad fallback. */
const caCore = require('../shared/ca-core');
const smartMoneyCore = require('../shared/smart-money-core');
const { createQuotePriceService } = require('./quote-price-service');

const DEXSCREENER_TOKEN_URL = 'https://api.dexscreener.com/latest/dex/tokens/';
const FOUR_MEME_TOKEN_URL = 'https://four.meme/meme-api/v1/private/token/get/v2?address=';
const MAX_HISTORY = 20;

function createCaService({
  fetcher = (...args) => fetch(...args),
  readClipboardText = () => '',
  quotePriceService = null
} = {}) {
  const history = [];
  const quotePrices = quotePriceService || createQuotePriceService({ fetcher });

  function pushHistory(snapshot) {
    const existingIdx = history.findIndex(item => item.address.toLowerCase() === snapshot.address.toLowerCase());
    if (existingIdx !== -1) history.splice(existingIdx, 1);
    history.unshift(snapshot);
    if (history.length > MAX_HISTORY) history.pop();
  }

  async function fetchOnChainTotalSupply(chainId, tokenAddress) {
    const mappedChain = chainId === 'ethereum' ? 'eth' : (chainId === 'solana' ? 'sol' : chainId);
    const info = smartMoneyCore.CHAINS?.[mappedChain];
    if (!info) return 0;

    if (info.type === 'solana') {
      for (const url of info.httpUrls || []) {
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), 3000);
        try {
          const r = await fetcher(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            credentials: 'omit',
            redirect: 'error',
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenSupply', params: [tokenAddress] }),
            signal: ac.signal
          });
          if (!r?.ok) continue;
          const j = await r.json();
          const val = j?.result?.value;
          if (val?.uiAmountString != null && Number(val.uiAmountString) > 0) return Number(val.uiAmountString);
          if (typeof val?.uiAmount === 'number' && val.uiAmount > 0) return val.uiAmount;
        } catch {} finally { clearTimeout(t); }
      }
      return 0;
    }

    for (const url of info.httpUrls || []) {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 3000);
      try {
        const call = (data) => fetcher(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: tokenAddress, data }, 'latest'] }),
          signal: ac.signal
        }).then(r => (r?.ok ? r.json() : null));
        const [supRes, decRes] = await Promise.all([call('0x18160ddd'), call('0x313ce567')]);
        const supHex = supRes?.result;
        const decHex = decRes?.result;
        if (typeof supHex === 'string' && /^0x[0-9a-fA-F]+$/.test(supHex)) {
          const decParsed = typeof decHex === 'string' && /^0x[0-9a-fA-F]+$/.test(decHex) ? parseInt(decHex, 16) : 18;
          const decimals = Number.isFinite(decParsed) && decParsed >= 0 && decParsed <= 36 ? decParsed : 18;
          const supply = smartMoneyCore.formatBigUnits(BigInt(supHex), decimals);
          if (supply > 0) return supply;
        }
      } catch {} finally { clearTimeout(t); }
    }
    return 0;
  }

  async function fetchFourMemeFallback(address) {
    if (!caCore.isValidEvmAddress(address)) return null;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4500);
    try {
      const res = await fetcher(`${FOUR_MEME_TOKEN_URL}${encodeURIComponent(address)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: ac.signal
      });
      if (!res?.ok) return null;
      const json = await res.json();
      const d = json?.data;
      if (!d || typeof d !== 'object' || (!d.symbol && !d.shortName && !d.name)) return null;

      const tp = d.tokenPrice || {};
      const bnbUsd = await quotePrices.getUsdPrice('BNB').catch(() => 0);
      const rawPrice = Number(tp.priceUsd) || (Number(tp.price) > 0 && bnbUsd > 0 ? Number(tp.price) * bnbUsd : 0);
      const rawMc = Number(tp.marketCapUsd) || Number(tp.marketCap) || (rawPrice > 0 && Number(d.totalAmount) > 0 ? rawPrice * Number(d.totalAmount) : 0);
      const changePct = Number(tp.dayIncrease);
      const change24h = Number.isFinite(changePct)
        ? { value: changePct, text: `${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}%` }
        : null;

      return {
        address,
        symbol: String(d.shortName || d.symbol || 'UNKNOWN').slice(0, 32),
        name: String(d.name || '').slice(0, 64),
        chainId: 'bsc',
        chainLabel: 'BSC',
        dexId: 'four.meme',
        priceUsd: rawPrice || null,
        priceText: caCore.formatUsdPrice(rawPrice),
        change5m: null,
        change1h: null,
        change24h,
        marketCapUsd: rawMc || null,
        marketCapText: caCore.formatCompactUsd(rawMc),
        liquidityUsd: null,
        liquidityText: '-',
        volume24hUsd: Number(tp.tradingUsd) || null,
        volume24hText: caCore.formatCompactUsd(tp.tradingUsd),
        gmgnUrl: caCore.gmgnTokenUrl('bsc', address),
        dexScreenerUrl: `https://four.meme/token/${encodeURIComponent(address)}`,
        fetchedAt: Date.now()
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchDexTokenSnapshot(extracted, { requireBaseMatch = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const url = `${DEXSCREENER_TOKEN_URL}${encodeURIComponent(extracted.address)}`;
      const response = await fetcher(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal
      });
      if (response.status === 429) throw new Error('DexScreener 请求限频，请稍后再试');
      if (!response.ok) throw new Error(`行情接口暂时不可用 (HTTP ${response.status})`);

      const text = await response.text();
      if (text.length > 1024 * 1024) throw new Error('行情返回数据过大');
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('行情数据格式异常'); }

      const best = caCore.selectBestPair(data?.pairs, extracted.address);
      if (!best) {
        if (requireBaseMatch) return null;
        if (extracted.chainHint === 'evm') {
          const fmSnap = await fetchFourMemeFallback(extracted.address);
          if (fmSnap) {
            pushHistory(fmSnap);
            return fmSnap;
          }
        }
        throw new Error('暂未收录该合约的链上流动性池，可能是尚未开盘或地址有误');
      }
      if (requireBaseMatch && !caCore.sameAddress(best?.baseToken?.address, extracted.address)) {
        return null;
      }

      const snapshot = caCore.formatCaSnapshot(best, extracted.address);
      if (!snapshot) {
        if (requireBaseMatch) return null;
        throw new Error('无法解析代币行情快照');
      }

      if (!requireBaseMatch && snapshot.priceUsd > 0 && !snapshot.marketCapUsd) {
        const supply = await fetchOnChainTotalSupply(snapshot.chainId, snapshot.address).catch(() => 0);
        if (supply > 0) {
          const estMc = snapshot.priceUsd * supply;
          if (Number.isFinite(estMc) && estMc >= 100 && estMc <= 1e13) {
            snapshot.marketCapUsd = estMc;
            snapshot.marketCapText = caCore.formatCompactUsd(estMc);
          }
        }
      }

      pushHistory(snapshot);
      return snapshot;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('查询合约超时，请检查网络后重试');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function lookupInput(rawInput) {
    const extracted = caCore.extractContractAddress(rawInput);
    if (!extracted) {
      throw new Error('未识别到有效的 EVM (0x...) 或 Solana 合约地址');
    }
    return fetchDexTokenSnapshot(extracted, { requireBaseMatch: false });
  }

  async function lookupAutoClipboardText(rawText) {
    const extracted = caCore.extractAutoClipboardCa(rawText);
    if (!extracted) return null;
    try {
      return await fetchDexTokenSnapshot(extracted, { requireBaseMatch: true });
    } catch {
      return null;
    }
  }

  async function lookupClipboard() {
    const text = String(readClipboardText() || '').trim();
    if (!text) throw new Error('剪贴板为空，请先复制代币合约地址或 GMGN/DexScreener 链接');
    return lookupInput(text);
  }

  function getHistory() {
    return history.slice();
  }

  return {
    lookupInput,
    lookupAutoClipboardText,
    lookupClipboard,
    getHistory
  };
}

module.exports = {
  createCaService
};
