/* Public Binance market ticker WebSocket + price/volatility alert sentinel. */
const EventEmitter = require('events');
const WebSocket = require('ws');
const alertsCore = require('../shared/alerts-core');

const REST_TICKER_URL = 'https://api.binance.com/api/v3/ticker/24hr';
const WS_STREAM_BASE = 'wss://stream.binance.com:9443/stream?streams=';

function createPriceService({
  getSettings,
  onRulesChanged,
  fetcher = (...args) => fetch(...args),
  WebSocketClass = WebSocket,
  now = Date.now,
  offlineMode = false
} = {}) {
  const emitter = new EventEmitter();
  const windowBuffer = new alertsCore.PriceWindowBuffer();
  const tickers = new Map();
  const recentTriggers = [];

  let running = false;
  let ws = null;
  let wsStatus = 'disconnected';
  let wsError = '';
  let subscribedKey = '';
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let broadcastTimer = null;

  function activeSymbols() {
    const s = getSettings();
    const set = new Set(s.priceWatchSymbols || []);
    for (const rule of s.priceAlertRules || []) {
      if (rule?.enabled && rule.symbol) set.add(rule.symbol);
    }
    return [...set].slice(0, 20);
  }

  function getStatus() {
    return {
      wsStatus,
      wsError,
      symbols: activeSymbols(),
      lastTickAt: [...tickers.values()].reduce((max, t) => Math.max(max, t.updatedAt || 0), 0)
    };
  }

  function getState() {
    const list = activeSymbols().map(symbol => tickers.get(symbol) || {
      symbol,
      price: null,
      openPrice: null,
      changePercent24h: null,
      updatedAt: 0
    });
    return {
      status: getStatus(),
      tickers: list,
      triggers: recentTriggers.slice(0, 30)
    };
  }

  function scheduleBroadcast() {
    if (broadcastTimer) return;
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      emitter.emit('state', getState());
    }, 900);
  }

  function handleTickerUpdate(symbol, price, openPrice) {
    const p = Number(price);
    const o = Number(openPrice);
    if (!symbol || !Number.isFinite(p) || p <= 0) return;

    const prev = tickers.get(symbol)?.price;
    const changePercent24h = Number.isFinite(o) && o > 0 ? ((p - o) / o) * 100 : null;
    tickers.set(symbol, {
      symbol,
      price: p,
      openPrice: Number.isFinite(o) ? o : null,
      changePercent24h,
      updatedAt: now()
    });

    const settings = getSettings();
    const rules = (settings.priceAlertRules || []).map(r => ({ ...r }));
    const events = alertsCore.evaluateTick({
      symbol,
      price: p,
      prevPrice: prev,
      now: now(),
      rules,
      windowBuffer
    });

    if (events.length) {
      onRulesChanged?.(rules);
      for (const evt of events) {
        recentTriggers.unshift(evt);
        if (recentTriggers.length > 30) recentTriggers.pop();
        if (settings.alertsEnabled && !settings.alertsDnd) {
          emitter.emit('alert', evt);
        }
      }
      emitter.emit('state', getState());
    } else {
      scheduleBroadcast();
    }
  }

  async function seedSnapshots(symbols) {
    if (offlineMode || !symbols.length) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const encoded = encodeURIComponent(JSON.stringify(symbols));
      const res = await fetcher(`${REST_TICKER_URL}?symbols=${encoded}`, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal
      });
      if (!res.ok) return;
      const rows = await res.json();
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        const sym = alertsCore.normalizeSymbol(row?.symbol);
        const price = Number(row?.lastPrice);
        const openPrice = Number(row?.openPrice);
        if (!sym || !Number.isFinite(price) || price <= 0) continue;
        if (!tickers.has(sym)) {
          tickers.set(sym, {
            symbol: sym,
            price,
            openPrice: Number.isFinite(openPrice) ? openPrice : null,
            changePercent24h: Number.isFinite(Number(row?.priceChangePercent)) ? Number(row.priceChangePercent) : null,
            updatedAt: now()
          });
          windowBuffer.push(sym, price, now());
        }
      }
      emitter.emit('state', getState());
    } catch {
      // Ignore transient initial snapshot errors; WS will stream live updates.
    } finally {
      clearTimeout(timer);
    }
  }

  function closeWs() {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (ws) {
      const target = ws;
      ws = null;
      try { target.terminate(); } catch {}
    }
  }

  function scheduleReconnect() {
    if (!running || offlineMode || !getSettings().alertsEnabled) return;
    clearTimeout(reconnectTimer);
    const delay = Math.min(30000, 1000 * Math.pow(2, reconnectAttempt)) + Math.round(Math.random() * 500);
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6);
    reconnectTimer = setTimeout(() => connectWs(), delay);
  }

  function connectWs() {
    if (!running || offlineMode || !getSettings().alertsEnabled) return;
    const symbols = activeSymbols();
    if (!symbols.length) {
      closeWs();
      subscribedKey = '';
      wsStatus = 'disconnected';
      emitter.emit('state', getState());
      return;
    }

    const nextKey = symbols.join(',');
    if (ws && subscribedKey === nextKey && (ws.readyState === WebSocketClass.OPEN || ws.readyState === WebSocketClass.CONNECTING)) {
      return;
    }

    closeWs();
    subscribedKey = nextKey;
    wsStatus = 'connecting';
    wsError = '';
    emitter.emit('state', getState());

    const streams = symbols.map(s => `${s.toLowerCase()}@miniTicker`).join('/');
    let socket;
    try {
      socket = new WebSocketClass(`${WS_STREAM_BASE}${streams}`, { handshakeTimeout: 10000 });
    } catch (error) {
      wsStatus = 'error';
      wsError = error.message;
      emitter.emit('state', getState());
      scheduleReconnect();
      return;
    }
    ws = socket;

    socket.on('open', () => {
      if (ws !== socket || !running) return;
      reconnectAttempt = 0;
      wsStatus = 'connected';
      wsError = '';
      emitter.emit('state', getState());
    });

    socket.on('message', rawData => {
      if (ws !== socket || !running) return;
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      const data = msg?.data || msg;
      if (data?.s && data?.c) {
        handleTickerUpdate(String(data.s).toUpperCase(), data.c, data.o);
      }
    });

    socket.on('error', err => {
      if (ws !== socket) return;
      wsStatus = 'error';
      wsError = err?.message || '行情 WS 异常';
      emitter.emit('state', getState());
    });

    socket.on('close', () => {
      if (ws !== socket) return;
      ws = null;
      wsStatus = 'disconnected';
      emitter.emit('state', getState());
      scheduleReconnect();
    });
  }

  function start() {
    if (running) return;
    running = true;
    const symbols = activeSymbols();
    if (!getSettings().alertsEnabled || offlineMode || !symbols.length) return;
    seedSnapshots(symbols).catch(() => {});
    connectWs();
  }

  function stop() {
    running = false;
    clearTimeout(broadcastTimer);
    broadcastTimer = null;
    closeWs();
    wsStatus = 'disconnected';
    emitter.emit('state', getState());
  }

  function refreshConfig() {
    if (!getSettings().alertsEnabled) {
      stop();
      return;
    }
    const symbols = activeSymbols();
    if (!running) {
      start();
      return;
    }
    if (!offlineMode) {
      if (symbols.join(',') !== subscribedKey) {
        seedSnapshots(symbols).catch(() => {});
        connectWs();
      } else {
        emitter.emit('state', getState());
      }
    }
  }

  function reconnect() {
    if (!running || offlineMode || !getSettings().alertsEnabled) return;
    closeWs();
    reconnectAttempt = 0;
    const symbols = activeSymbols();
    seedSnapshots(symbols).catch(() => {});
    connectWs();
  }

  function triggerSampleAlert(direction = 'up') {
    const isUp = direction !== 'down';
    const sample = {
      id: `sample:${Date.now()}`,
      ruleId: 'sample',
      kind: 'volatility',
      symbol: 'BTCUSDT',
      price: tickers.get('BTCUSDT')?.price || (isUp ? 98500 : 88200),
      direction: isUp ? 'up' : 'down',
      changePercent: isUp ? 3.85 : -3.62,
      windowMinutes: 5,
      at: now(),
      petAction: isUp ? 'profit' : 'comfort',
      title: `BTCUSDT 5m ${isUp ? '急涨 +3.85%' : '急跌 -3.62%'}（演示）`,
      detail: isUp ? '94,850.00 → 98,500.00' : '91,510.00 → 88,200.00',
      tradeUrl: alertsCore.tradeUrlForSymbol('BTCUSDT')
    };
    recentTriggers.unshift(sample);
    if (recentTriggers.length > 30) recentTriggers.pop();
    emitter.emit('alert', sample);
    emitter.emit('state', getState());
    return sample;
  }

  return {
    on: (...args) => emitter.on(...args),
    off: (...args) => emitter.off(...args),
    start,
    stop,
    reconnect,
    refreshConfig,
    handleTickerUpdate,
    triggerSampleAlert,
    getStatus,
    getState
  };
}

module.exports = {
  REST_TICKER_URL,
  WS_STREAM_BASE,
  createPriceService
};
