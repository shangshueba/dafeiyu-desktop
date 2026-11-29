/* Price alert normalization, rolling volatility window, and tick evaluation. */
(function (root) {
  'use strict';

  const VALID_ID = /^[A-Za-z0-9_-]{1,64}$/;

  function normalizeSymbol(raw) {
    let text = String(raw || '').trim().toUpperCase();
    if (!text) return '';
    text = text.replace(/[\s/_-]+/g, '');
    if (!/^[A-Z0-9]{2,20}$/.test(text)) return '';
    if (!/(USDT|USDC|FDUSD)$/.test(text) && !(text.length >= 6 && /(BTC|ETH|BNB)$/.test(text)) && text.length <= 10) {
      text += 'USDT';
    }
    return /^[A-Z0-9]{4,20}$/.test(text) ? text : '';
  }

  function sanitizeWatchSymbols(list) {
    const defaults = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
    if (!Array.isArray(list)) return defaults;
    const seen = new Set();
    for (const raw of list) {
      const symbol = normalizeSymbol(raw);
      if (symbol) seen.add(symbol);
      if (seen.size >= 20) break;
    }
    return seen.size ? [...seen] : [];
  }

  function sanitizeRule(raw = {}) {
    if (!raw || typeof raw !== 'object') return null;
    const symbol = normalizeSymbol(raw.symbol);
    if (!symbol) return null;
    const type = raw.type === 'volatility' ? 'volatility' : 'target';
    const id = typeof raw.id === 'string' && VALID_ID.test(raw.id)
      ? raw.id
      : `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const enabled = raw.enabled !== false;
    const cooldownMs = Math.min(24 * 3600000, Math.max(10000, Number(raw.cooldownMs) || 300000));
    const lastTriggeredAt = Number.isFinite(Number(raw.lastTriggeredAt)) && Number(raw.lastTriggeredAt) > 0
      ? Number(raw.lastTriggeredAt)
      : 0;

    if (type === 'target') {
      const targetPrice = Number(raw.targetPrice);
      if (!Number.isFinite(targetPrice) || targetPrice <= 0) return null;
      const direction = raw.direction === 'below' ? 'below' : 'above';
      const repeat = raw.repeat === 'cooldown' ? 'cooldown' : 'once';
      return {
        id,
        type,
        symbol,
        enabled,
        direction,
        targetPrice,
        repeat,
        cooldownMs,
        lastTriggeredAt
      };
    }

    const windowMinutes = Math.min(60, Math.max(1, Math.round(Number(raw.windowMinutes) || 5)));
    const thresholdPercent = Math.min(500, Math.max(0.1, Number(raw.thresholdPercent) || 3));
    const direction = ['up', 'down', 'both'].includes(raw.direction) ? raw.direction : 'both';
    return {
      id,
      type,
      symbol,
      enabled,
      windowMinutes,
      thresholdPercent,
      direction,
      cooldownMs,
      lastTriggeredAt
    };
  }

  function sanitizeRules(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const ids = new Set();
    for (const item of list) {
      const rule = sanitizeRule(item);
      if (!rule || ids.has(rule.id)) continue;
      ids.add(rule.id);
      out.push(rule);
      if (out.length >= 50) break;
    }
    return out;
  }

  class PriceWindowBuffer {
    constructor({ bucketMs = 5000, maxAgeMs = 65 * 60000 } = {}) {
      this.bucketMs = bucketMs;
      this.maxAgeMs = maxAgeMs;
      this.series = new Map();
    }

    push(symbol, price, at = Date.now()) {
      const p = Number(price);
      if (!symbol || !Number.isFinite(p) || p <= 0 || !Number.isFinite(at)) return;
      let list = this.series.get(symbol);
      if (!list) {
        list = [];
        this.series.set(symbol, list);
      }
      const bucket = Math.floor(at / this.bucketMs) * this.bucketMs;
      const last = list.at(-1);
      if (last && last.bucket === bucket) {
        last.price = p;
        last.at = at;
      } else {
        list.push({ bucket, at, price: p });
      }
      const cutoff = at - this.maxAgeMs;
      while (list.length > 1 && list[0].at < cutoff) {
        list.shift();
      }
    }

    oldestInWindow(symbol, windowMs, now = Date.now()) {
      const list = this.series.get(symbol);
      if (!list || !list.length) return null;
      const start = now - windowMs;
      // Pick the first sample at or after window start, or the closest earlier boundary sample if recent.
      for (const sample of list) {
        if (sample.at >= start) return sample;
      }
      return list[list.length - 1];
    }

    clear(symbol) {
      if (symbol) this.series.delete(symbol);
      else this.series.clear();
    }
  }

  function formatPrice(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '-';
    if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n >= 1) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    if (n >= 0.0001) return n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    return n.toPrecision(4);
  }

  function tradeUrlForSymbol(symbol) {
    const s = normalizeSymbol(symbol);
    if (!s) return 'https://www.binance.com/zh-CN/trade/BTC_USDT';
    const base = s.replace(/(USDT|USDC|FDUSD|BTC|ETH|BNB)$/, '');
    const quote = s.slice(base.length) || 'USDT';
    return `https://www.binance.com/zh-CN/trade/${encodeURIComponent(base)}_${encodeURIComponent(quote)}`;
  }

  function evaluateTick({ symbol, price, prevPrice, now = Date.now(), rules = [], windowBuffer = null } = {}) {
    const sym = normalizeSymbol(symbol);
    const current = Number(price);
    const previous = Number(prevPrice);
    if (!sym || !Number.isFinite(current) || current <= 0) return [];

    if (windowBuffer) windowBuffer.push(sym, current, now);
    const events = [];

    for (const rule of rules) {
      if (!rule || !rule.enabled || rule.symbol !== sym) continue;

      if (rule.type === 'target') {
        if (!Number.isFinite(previous) || previous <= 0) continue;
        const crossed = rule.direction === 'above'
          ? previous < rule.targetPrice && current >= rule.targetPrice
          : previous > rule.targetPrice && current <= rule.targetPrice;
        if (!crossed) continue;
        if (rule.repeat === 'once' && rule.lastTriggeredAt > 0) continue;
        if (rule.repeat === 'cooldown' && rule.lastTriggeredAt > 0 && now - rule.lastTriggeredAt < rule.cooldownMs) continue;

        rule.lastTriggeredAt = now;
        if (rule.repeat === 'once') rule.enabled = false;
        const isUp = rule.direction === 'above';
        events.push({
          id: `${rule.id}:${now}`,
          ruleId: rule.id,
          kind: 'target',
          symbol: sym,
          price: current,
          targetPrice: rule.targetPrice,
          direction: rule.direction,
          changePercent: ((current - previous) / previous) * 100,
          at: now,
          petAction: isUp ? 'profit' : 'comfort',
          title: `${sym} ${isUp ? '突破' : '跌破'} ${formatPrice(rule.targetPrice)}`,
          detail: `当前价格 ${formatPrice(current)}`,
          tradeUrl: tradeUrlForSymbol(sym)
        });
        continue;
      }

      if (rule.type === 'volatility' && windowBuffer) {
        if (rule.lastTriggeredAt > 0 && now - rule.lastTriggeredAt < rule.cooldownMs) continue;
        const windowMs = rule.windowMinutes * 60000;
        const baseline = windowBuffer.oldestInWindow(sym, windowMs, now);
        if (!baseline || baseline.price <= 0) continue;
        // Require at least 15s (or 10% of window, capped at 30s) of span to prevent noise on first tick.
        const minSpan = Math.min(30000, Math.max(5000, windowMs * 0.1));
        if (now - baseline.at < minSpan) continue;

        const pct = ((current - baseline.price) / baseline.price) * 100;
        const matchesDir = rule.direction === 'both'
          ? Math.abs(pct) >= rule.thresholdPercent
          : rule.direction === 'up'
            ? pct >= rule.thresholdPercent
            : pct <= -rule.thresholdPercent;
        if (!matchesDir) continue;

        rule.lastTriggeredAt = now;
        const isUp = pct >= 0;
        const signedPct = `${isUp ? '+' : ''}${pct.toFixed(2)}%`;
        events.push({
          id: `${rule.id}:${now}`,
          ruleId: rule.id,
          kind: 'volatility',
          symbol: sym,
          price: current,
          targetPrice: baseline.price,
          direction: isUp ? 'up' : 'down',
          changePercent: pct,
          windowMinutes: rule.windowMinutes,
          at: now,
          petAction: isUp ? 'profit' : 'comfort',
          title: `${sym} ${rule.windowMinutes}m ${isUp ? '急涨' : '急跌'} ${signedPct}`,
          detail: `${formatPrice(baseline.price)} → ${formatPrice(current)}`,
          tradeUrl: tradeUrlForSymbol(sym)
        });
      }
    }

    return events;
  }

  const api = {
    normalizeSymbol,
    sanitizeWatchSymbols,
    sanitizeRule,
    sanitizeRules,
    PriceWindowBuffer,
    formatPrice,
    tradeUrlForSymbol,
    evaluateTick
  };

  root.DafeiyuAlerts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
