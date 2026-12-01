/* Keyless 60s-cached USD price resolver for native gas/quote tokens (BNB, ETH, SOL, HYPE, OKB) and stablecoins. */
'use strict';

const STABLE_SYMBOLS = new Set([
  'USDT', 'USDC', 'USD1', 'USDT0', 'FDUSD', 'BUSD', 'DAI', 'USDBC', 'USDC.E', 'USDG'
]);

const BINANCE_URL = 'https://api.binance.com/api/v3/ticker/price?symbols=%5B%22BNBUSDT%22,%22ETHUSDT%22,%22SOLUSDT%22%5D';
const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';
const OKX_OKB_URL = 'https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT';

function createQuotePriceService({
  fetcher = (...args) => fetch(...args),
  now = Date.now,
  ttlMs = 60000
} = {}) {
  const prices = new Map();
  let updatedAt = 0;
  let inflight = null;

  async function fetchJson(url, options = {}, timeoutMs = 3500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetcher(url, {
        credentials: 'omit',
        redirect: 'error',
        ...options,
        signal: controller.signal
      });
      if (!res?.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function refreshAll() {
    const [binanceData, hlData, okxData] = await Promise.all([
      fetchJson(BINANCE_URL, { method: 'GET', headers: { Accept: 'application/json' } }),
      fetchJson(HYPERLIQUID_INFO_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ type: 'allMids' })
      }),
      fetchJson(OKX_OKB_URL, { method: 'GET', headers: { Accept: 'application/json' } })
    ]);

    const next = new Map();
    if (Array.isArray(binanceData)) {
      for (const row of binanceData) {
        const p = Number(row?.price);
        if (!Number.isFinite(p) || p <= 0) continue;
        if (row.symbol === 'BNBUSDT') next.set('BNB', p);
        else if (row.symbol === 'ETHUSDT') next.set('ETH', p);
        else if (row.symbol === 'SOLUSDT') next.set('SOL', p);
      }
    }

    if (hlData && typeof hlData === 'object') {
      for (const sym of ['HYPE', 'BNB', 'ETH', 'SOL']) {
        if (!next.has(sym)) {
          const p = Number(hlData[sym]);
          if (Number.isFinite(p) && p > 0) next.set(sym, p);
        }
      }
    }

    const okbPrice = Number(okxData?.data?.[0]?.last);
    if (Number.isFinite(okbPrice) && okbPrice > 0) {
      next.set('OKB', okbPrice);
    }

    if (next.size > 0) {
      for (const [k, v] of next.entries()) {
        prices.set(k, v);
      }
    }
    updatedAt = now();
  }

  async function getUsdPrice(rawSymbol) {
    const sym = String(rawSymbol || '').trim().toUpperCase();
    if (!sym) return 0;
    if (STABLE_SYMBOLS.has(sym)) return 1;

    const normalized = sym === 'WBNB' ? 'BNB'
      : sym === 'WETH' ? 'ETH'
      : sym === 'WSOL' ? 'SOL'
      : sym === 'WHYPE' ? 'HYPE'
      : sym === 'WOKB' ? 'OKB'
      : sym;

    const expired = !updatedAt || (now() - updatedAt >= ttlMs);
    if (expired || !prices.has(normalized)) {
      if (!inflight) {
        inflight = refreshAll().finally(() => { inflight = null; });
      }
      await inflight;
    }

    return prices.get(normalized) || 0;
  }

  return {
    getUsdPrice
  };
}

module.exports = {
  createQuotePriceService
};
