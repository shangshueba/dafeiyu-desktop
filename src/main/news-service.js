/* Equation News (eqn.news) WebSocket + low-latency ETag REST service. */
const EventEmitter = require('events');
const WebSocket = require('ws');
const newsCore = require('../shared/news-core');

const WS_URL = 'wss://api.eqn.news/public/ws';
const TREE_WS_URL = 'wss://news.treeofalpha.com/ws';
const REST_BASE = 'https://api.eqn.news/public/v1/news';
const FAST_FEED_URL = `${REST_BASE}?limit=25`;
const VIP_CHANNELS = Object.freeze(['cz', 'elon']);
const FAST_POLL_MS = 1000;
const VIP_POLL_MS = 1500;
const FALLBACK_POLL_MS = 20000;
const FULL_RECONCILE_MS = 30000;
const PERSIST_DEBOUNCE_MS = 1500;
const MAX_HISTORY = 200;
const MAX_SEEN_IDS = 3000;
const MAX_POPUP_AGE_MS = 15 * 60 * 1000;

function createNewsService({
  historyStore,
  getSettings,
  fetcher = (...args) => fetch(...args),
  WebSocketClass = WebSocket,
  now = Date.now,
  offlineMode = false,
  fastPollMs = FAST_POLL_MS,
  vipPollMs = VIP_POLL_MS,
  fallbackPollMs = FALLBACK_POLL_MS,
  reconcileMs = FULL_RECONCILE_MS,
  persistDebounceMs = PERSIST_DEBOUNCE_MS,
  maxPopupAgeMs = MAX_POPUP_AGE_MS,
  enableTreeWs = true
} = {}) {
  const emitter = new EventEmitter();
  const saved = historyStore?.read?.() || { items: [] };
  let items = Array.isArray(saved.items)
    ? saved.items.map(raw => newsCore.normalizeNewsItem(raw)).filter(Boolean).slice(0, MAX_HISTORY)
    : [];

  let readAllBeforeMs = Number.isFinite(saved?.readAllBeforeMs) && saved.readAllBeforeMs > 0
    ? saved.readAllBeforeMs
    : 0;

  const seenIds = new Set(
    Array.isArray(saved?.seenIds)
      ? saved.seenIds.filter(id => typeof id === 'string' && id)
      : []
  );

  function seenKeysForItem(item) {
    const keys = [];
    if (item?.id) keys.push(String(item.id));
    if (item?.no) keys.push(`eqn:${item.no}`);
    if (item?.tweetId) keys.push(`tweet:${item.tweetId}`);
    return keys;
  }

  function recordSeen(item) {
    for (const key of seenKeysForItem(item)) {
      seenIds.delete(key);
      seenIds.add(key);
    }
    while (seenIds.size > MAX_SEEN_IDS) {
      const oldest = seenIds.values().next().value;
      if (!oldest) break;
      seenIds.delete(oldest);
    }
  }

  function hasSeen(item) {
    return seenKeysForItem(item).some(key => seenIds.has(key));
  }

  for (const existingItem of items) {
    if (readAllBeforeMs > 0 && existingItem.timestampMs <= readAllBeforeMs && !existingItem.read) {
      existingItem.read = true;
    }
    recordSeen(existingItem);
  }

  function getSubscribedChannels(settings = getSettings()) {
    return Array.isArray(settings?.newsChannels) && settings.newsChannels.length
      ? settings.newsChannels
      : ['main', 'binance'];
  }

  function channelsSig(settings = getSettings()) {
    return [...new Set(getSubscribedChannels(settings))].sort().join(',');
  }

  let running = false;
  let ws = null;
  let wsStatus = 'disconnected'; // disconnected | connecting | connected | error
  let wsError = '';
  let lastMessageAt = 0;
  let lastSyncAt = 0;
  let pingTimer = null;
  let reconnectTimer = null;
  let fastPollTimer = null;
  let vipPollTimer = null;
  let reconcileTimer = null;
  let persistTimer = null;
  let persistDirty = false;
  let lastEmittedStatusSig = '';
  let fastPollIntervalActive = 0;
  let lastChannelsSig = channelsSig();
  let reconnectAttempt = 0;
  let syncInFlight = null;
  let fastPollInFlight = null;
  let vipPollInFlight = null;
  let backoffUntil = 0;
  let treeWs = null;
  let treeReconnectTimer = null;
  let treeReconnectAttempt = 0;
  const etagCache = new Map();

  function flushPersist() {
    clearTimeout(persistTimer);
    persistTimer = null;
    if (!persistDirty) return;
    persistDirty = false;
    historyStore?.write?.({
      items: items.slice(0, MAX_HISTORY),
      seenIds: Array.from(seenIds).slice(-MAX_SEEN_IDS),
      readAllBeforeMs
    });
  }

  function schedulePersist() {
    persistDirty = true;
    if (!persistDebounceMs || persistDebounceMs <= 0) {
      flushPersist();
      return;
    }
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flushPersist();
    }, persistDebounceMs);
  }

  function needsFastPoll() {
    const settings = getSettings();
    const channels = Array.isArray(settings?.newsChannels) && settings.newsChannels.length
      ? settings.newsChannels
      : ['main', 'binance'];
    return wsStatus !== 'connected' || channels.some(ch => ch && ch !== 'main');
  }

  function emitStatusIfChanged() {
    const status = getStatus();
    const sig = `${status.wsStatus}|${status.wsError}|${status.totalCount}|${status.unreadCount}`;
    if (sig === lastEmittedStatusSig) return;
    lastEmittedStatusSig = sig;
    emitter.emit('status', status);
  }

  function setStatus(status, error = '') {
    wsStatus = status;
    wsError = error;
    scheduleTimers();
    emitStatusIfChanged();
  }

  function getStatus() {
    return {
      wsStatus,
      wsError,
      lastMessageAt,
      lastSyncAt,
      totalCount: items.length,
      unreadCount: items.filter(item => !item.read).length
    };
  }

  function getState() {
    return {
      status: getStatus(),
      items: items.slice(0, MAX_HISTORY)
    };
  }

  function ingestItems(rawList, { defaultChannel = 'main', silent = false } = {}) {
    if (!Array.isArray(rawList) || !rawList.length) return { added: 0, updated: 0 };
    const settings = getSettings();
    const subscribed = getSubscribedChannels(settings);
    const currentTime = now();
    let added = 0;
    let updated = 0;
    const newlyPushed = [];

    for (const raw of rawList) {
      const normalized = newsCore.normalizeNewsItem(raw, { defaultChannel });
      if (!normalized) continue;
      const matchesSubscribed = (normalized.channels || ['main']).some(ch => subscribed.includes(ch));
      if (!matchesSubscribed) continue;

      const idx = newsCore.findSameItemIndex(items, normalized);
      if (idx !== -1) {
        const merged = newsCore.mergeNewsItem(items[idx], normalized);
        recordSeen(merged);
        if (JSON.stringify(merged) !== JSON.stringify(items[idx])) {
          items[idx] = merged;
          updated++;
        }
        continue;
      }

      const wasSeen = hasSeen(normalized);
      const beforeReadAll = readAllBeforeMs > 0 && normalized.timestampMs <= readAllBeforeMs;
      const tooOldForPopup = maxPopupAgeMs > 0 && (currentTime - normalized.timestampMs) > maxPopupAgeMs;
      recordSeen(normalized);

      if (wasSeen) {
        normalized.read = true;
        const oldestStoredTs = items.length ? (items[items.length - 1]?.timestampMs || 0) : 0;
        if (items.length < MAX_HISTORY || normalized.timestampMs > oldestStoredTs) {
          items.push(normalized);
          added++;
        }
        continue;
      }

      if (silent || beforeReadAll || tooOldForPopup) normalized.read = true;
      items.push(normalized);
      added++;

      if (!silent && !beforeReadAll && !tooOldForPopup && settings.newsEnabled) {
        const verdict = newsCore.evaluateNewsItem(normalized, settings);
        if (verdict.deliver) {
          newlyPushed.push({
            item: normalized,
            priority: verdict.priority,
            matchedKeywords: verdict.matchedKeywords
          });
        }
      }
    }

    if (added || updated) {
      items.sort((a, b) => b.timestampMs - a.timestampMs);
      items = items.slice(0, MAX_HISTORY);
    }

    // Emit real-time desktop popup BEFORE synchronous disk persistence so Windows EPERM/rename retries never stall alerts.
    for (const entry of newlyPushed) {
      emitter.emit('push', entry);
    }

    if (added || updated) {
      schedulePersist();
      emitStatusIfChanged();
      emitter.emit('update', getState());
    }

    return { added, updated };
  }

  async function fetchFeed(url, { timeoutMs = 8000 } = {}) {
    if (now() < backoffUntil) {
      return { skipped: true, items: [] };
    }
    const headers = { Accept: 'application/json' };
    const cachedEtag = etagCache.get(url);
    if (cachedEtag) {
      headers['If-None-Match'] = cachedEtag;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetcher(url, {
        method: 'GET',
        headers,
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal
      });
      if (res.status === 304) {
        return { notModified: true, items: [] };
      }
      if (res.status === 429) {
        const retryRaw = Number(res.headers?.get?.('retry-after'));
        const retrySec = Number.isFinite(retryRaw) ? retryRaw : 12;
        const retryMs = Math.min(60000, Math.max(10000, retrySec * 1000));
        backoffUntil = now() + retryMs;
        return { rateLimited: true, items: [] };
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const nextEtag = res.headers?.get?.('etag');
      if (nextEtag) {
        etagCache.set(url, nextEtag);
      }
      const data = await res.json();
      return { notModified: false, items: Array.isArray(data?.items) ? data.items : [] };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchChannel(channel, limit = 20) {
    const url = `${REST_BASE}?channel=${encodeURIComponent(channel)}&limit=${limit}`;
    const res = await fetchFeed(url, { timeoutMs: 10000 });
    return res.items;
  }

  async function pollFast({ silent = false } = {}) {
    if (offlineMode) return { synced: false, offline: true };
    if (now() < backoffUntil) return { synced: false, rateLimited: true };
    if (fastPollInFlight) return fastPollInFlight;
    fastPollInFlight = (async () => {
      try {
        const res = await fetchFeed(FAST_FEED_URL, { timeoutMs: 5000 });
        if (res.skipped || res.rateLimited) {
          return { synced: false, rateLimited: Boolean(res.rateLimited) };
        }
        let added = 0;
        let updated = 0;
        if (!res.notModified && res.items.length) {
          const ingested = ingestItems(res.items, { defaultChannel: 'main', silent });
          added = ingested.added;
          updated = ingested.updated;
        }
        lastSyncAt = now();
        emitStatusIfChanged();
        return { synced: true, notModified: Boolean(res.notModified), added, updated };
      } catch (error) {
        return { synced: false, error: error.message };
      } finally {
        fastPollInFlight = null;
      }
    })();
    return fastPollInFlight;
  }

  async function pollVipChannels({ silent = false } = {}) {
    if (offlineMode) return { synced: false, offline: true };
    if (now() < backoffUntil) return { synced: false, rateLimited: true };
    if (vipPollInFlight) return vipPollInFlight;
    const vipList = getSubscribedChannels().filter(ch => VIP_CHANNELS.includes(ch));
    if (!vipList.length) return { synced: true, added: 0, updated: 0 };

    vipPollInFlight = (async () => {
      try {
        const results = await Promise.allSettled(
          vipList.map(async ch => {
            const url = `${REST_BASE}?channel=${encodeURIComponent(ch)}&limit=5`;
            const res = await fetchFeed(url, { timeoutMs: 4500 });
            return { ch, res };
          })
        );
        let added = 0;
        let updated = 0;
        let rateLimited = false;
        for (const r of results) {
          if (r.status !== 'fulfilled') continue;
          const { ch, res } = r.value;
          if (res.rateLimited) {
            rateLimited = true;
            continue;
          }
          if (!res.notModified && !res.skipped && res.items.length) {
            const ingested = ingestItems(res.items, { defaultChannel: ch, silent });
            added += ingested.added;
            updated += ingested.updated;
          }
        }
        lastSyncAt = now();
        if (added || updated) emitStatusIfChanged();
        return { synced: !rateLimited, rateLimited, added, updated };
      } catch (error) {
        return { synced: false, error: error.message };
      } finally {
        vipPollInFlight = null;
      }
    })();
    return vipPollInFlight;
  }

  async function syncNow({ silent = false } = {}) {
    if (offlineMode) return { synced: false, offline: true };
    if (now() < backoffUntil) return { synced: false, rateLimited: true };
    if (syncInFlight) return syncInFlight;
    syncInFlight = (async () => {
      const settings = getSettings();
      const channels = Array.isArray(settings.newsChannels) && settings.newsChannels.length
        ? settings.newsChannels
        : ['main'];
      const uniqueChannels = [...new Set(['main', ...channels])].slice(0, newsCore.AVAILABLE_CHANNELS.length);
      try {
        const results = await Promise.allSettled(
          uniqueChannels.map(async ch => ({ ch, rows: await fetchChannel(ch, ch === 'main' ? 25 : 15) }))
        );
        let added = 0;
        let updated = 0;
        for (const r of results) {
          if (r.status !== 'fulfilled') continue;
          const res = ingestItems(r.value.rows, { defaultChannel: r.value.ch, silent });
          added += res.added;
          updated += res.updated;
        }
        lastSyncAt = now();
        emitStatusIfChanged();
        return { synced: true, added, updated };
      } catch (error) {
        return { synced: false, error: error.message };
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  }

  function clearWsTimers() {
    clearInterval(pingTimer);
    pingTimer = null;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function clearPollTimers() {
    clearInterval(fastPollTimer);
    fastPollTimer = null;
    fastPollIntervalActive = 0;
    clearInterval(vipPollTimer);
    vipPollTimer = null;
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }

  function needsTreeWs() {
    const settings = getSettings();
    if (!enableTreeWs || !running || offlineMode || !settings.newsEnabled) return false;
    return getSubscribedChannels(settings).some(ch => ch === 'cz' || ch === 'elon' || ch === 'binance');
  }

  function stopTreeWs() {
    clearTimeout(treeReconnectTimer);
    treeReconnectTimer = null;
    treeReconnectAttempt = 0;
    if (treeWs) {
      const target = treeWs;
      treeWs = null;
      try { target.terminate(); } catch {}
    }
  }

  function scheduleTreeReconnect() {
    if (!needsTreeWs()) return;
    clearTimeout(treeReconnectTimer);
    const base = Math.min(60000, 2000 * Math.pow(2, treeReconnectAttempt));
    const jitter = Math.round(Math.random() * 600);
    treeReconnectAttempt = Math.min(treeReconnectAttempt + 1, 5);
    treeReconnectTimer = setTimeout(() => {
      connectTreeWs();
    }, base + jitter);
  }

  function connectTreeWs() {
    if (!needsTreeWs()) return;
    if (treeWs && (treeWs.readyState === WebSocketClass.OPEN || treeWs.readyState === WebSocketClass.CONNECTING)) return;
    clearTimeout(treeReconnectTimer);
    treeReconnectTimer = null;

    let socket;
    try {
      socket = new WebSocketClass(TREE_WS_URL, { handshakeTimeout: 10000 });
    } catch {
      scheduleTreeReconnect();
      return;
    }
    treeWs = socket;

    socket.on('open', () => {
      if (treeWs !== socket || !needsTreeWs()) return;
      treeReconnectAttempt = 0;
    });

    socket.on('message', rawData => {
      if (treeWs !== socket || !running) return;
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      let parsed;
      try { parsed = JSON.parse(text); } catch { return; }
      const normalized = newsCore.normalizeTreeNewsItem(parsed);
      if (normalized) {
        ingestItems([normalized], { defaultChannel: normalized.channels[0] || 'cz', silent: false });
      }
    });

    socket.on('error', () => {
      // Secondary tweet acceleration stream; primary eqn.news status remains unchanged.
    });

    socket.on('close', () => {
      if (treeWs !== socket) return;
      treeWs = null;
      if (needsTreeWs()) {
        scheduleTreeReconnect();
      }
    });
  }

  function scheduleTimers() {
    if (!running || offlineMode || !getSettings().newsEnabled) {
      clearPollTimers();
      stopTreeWs();
      return;
    }
    const desiredFastMs = needsFastPoll() ? fastPollMs : fallbackPollMs;
    if (!fastPollTimer || fastPollIntervalActive !== desiredFastMs) {
      clearInterval(fastPollTimer);
      fastPollIntervalActive = desiredFastMs;
      fastPollTimer = setInterval(() => {
        if (running && getSettings().newsEnabled) {
          pollFast({ silent: false }).catch(() => {});
        }
      }, desiredFastMs);
    }
    const hasVip = getSubscribedChannels().some(ch => VIP_CHANNELS.includes(ch));
    if (hasVip && !vipPollTimer) {
      vipPollTimer = setInterval(() => {
        if (running && getSettings().newsEnabled) {
          pollVipChannels({ silent: false }).catch(() => {});
        }
      }, vipPollMs);
    } else if (!hasVip && vipPollTimer) {
      clearInterval(vipPollTimer);
      vipPollTimer = null;
    }
    if (!reconcileTimer) {
      reconcileTimer = setInterval(() => {
        if (running && getSettings().newsEnabled) {
          syncNow({ silent: false }).catch(() => {});
        }
      }, reconcileMs);
    }
    if (needsTreeWs()) {
      connectTreeWs();
    } else {
      stopTreeWs();
    }
  }

  function scheduleReconnect() {
    if (!running || offlineMode || !getSettings().newsEnabled) return;
    clearTimeout(reconnectTimer);
    const base = Math.min(30000, 1000 * Math.pow(2, reconnectAttempt));
    const jitter = Math.round(Math.random() * 600);
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6);
    reconnectTimer = setTimeout(() => {
      connectWs();
    }, base + jitter);
  }

  function connectWs() {
    if (!running || offlineMode || !getSettings().newsEnabled) return;
    if (ws && (ws.readyState === WebSocketClass.OPEN || ws.readyState === WebSocketClass.CONNECTING)) return;

    clearWsTimers();
    setStatus('connecting', '');

    let socket;
    try {
      socket = new WebSocketClass(WS_URL, { handshakeTimeout: 10000 });
    } catch (error) {
      setStatus('error', error.message);
      scheduleReconnect();
      return;
    }
    ws = socket;

    socket.on('open', () => {
      if (ws !== socket || !running) return;
      reconnectAttempt = 0;
      lastMessageAt = now();
      setStatus('connected', '');
      pingTimer = setInterval(() => {
        if (socket.readyState === WebSocketClass.OPEN) {
          try { socket.send('ping'); } catch {}
        }
      }, 30000);
    });

    socket.on('message', rawData => {
      if (ws !== socket || !running) return;
      lastMessageAt = now();
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      if (text === 'pong' || text === 'ping') return;
      let parsed;
      try { parsed = JSON.parse(text); } catch { return; }
      if (parsed && typeof parsed === 'object') {
        ingestItems([parsed], { defaultChannel: 'main', silent: false });
      }
    });

    socket.on('error', err => {
      if (ws !== socket) return;
      setStatus('error', err?.message || 'WebSocket 连接异常');
    });

    socket.on('close', () => {
      if (ws !== socket) return;
      ws = null;
      clearInterval(pingTimer);
      pingTimer = null;
      if (running && getSettings().newsEnabled) {
        setStatus('disconnected', '');
        scheduleReconnect();
      } else {
        setStatus('disconnected', '');
      }
    });
  }

  function start() {
    if (running) return;
    running = true;
    const settings = getSettings();
    lastChannelsSig = channelsSig(settings);
    if (!settings.newsEnabled || offlineMode) return;

    syncNow({ silent: true }).catch(() => {});
    connectWs();
    scheduleTimers();
  }

  function stop() {
    running = false;
    clearWsTimers();
    clearPollTimers();
    stopTreeWs();
    flushPersist();
    if (ws) {
      const target = ws;
      ws = null;
      try { target.terminate(); } catch {}
    }
    setStatus('disconnected', '');
  }

  function refreshConfig() {
    const settings = getSettings();
    const enabled = Boolean(settings.newsEnabled);
    const nextSig = channelsSig(settings);
    if (!enabled) {
      lastChannelsSig = nextSig;
      stop();
      return;
    }
    if (!running) {
      start();
    } else if (!offlineMode) {
      scheduleTimers();
      if (nextSig !== lastChannelsSig) {
        lastChannelsSig = nextSig;
        syncNow({ silent: true }).catch(() => {});
      }
    }
  }

  function reconnect() {
    if (!running || offlineMode || !getSettings().newsEnabled) return;
    if (ws) {
      try { ws.terminate(); } catch {}
      ws = null;
    }
    reconnectAttempt = 0;
    connectWs();
    stopTreeWs();
    if (needsTreeWs()) connectTreeWs();
    syncNow({ silent: true }).catch(() => {});
  }

  function markRead(id) {
    let changed = false;
    for (const item of items) {
      if (item.id === id) {
        recordSeen(item);
        if (!item.read) {
          item.read = true;
          changed = true;
        }
      }
    }
    if (changed) {
      persistDirty = true;
      flushPersist();
      emitStatusIfChanged();
      emitter.emit('update', getState());
    }
    emitter.emit('read', id);
    return getState();
  }

  function markAllRead() {
    let changed = false;
    for (const item of items) {
      recordSeen(item);
      if (!item.read) {
        item.read = true;
        changed = true;
      }
    }
    const nextWatermark = Math.max(readAllBeforeMs, now(), items[0]?.timestampMs || 0);
    if (nextWatermark !== readAllBeforeMs) {
      readAllBeforeMs = nextWatermark;
      changed = true;
    }
    if (changed) {
      persistDirty = true;
      flushPersist();
      emitStatusIfChanged();
      emitter.emit('update', getState());
    }
    emitter.emit('read-all');
    return getState();
  }

  function emitSamplePush() {
    const item = newsCore.normalizeNewsItem({
      no: Date.now() % 1000000,
      time: new Date().toISOString(),
      channels: ['main'],
      source: '方程式新闻 · 演示',
      zh: '【演示快讯】BTC 与 SOL 交易量显著放大，关注重要支撑位突破情况。',
      en: 'Demo News: BTC and SOL volume surging.',
      coins: ['BTC', 'SOL'],
      url: 'https://eqn.news/'
    });
    ingestItems([item], { silent: true });
    const entry = { item, priority: 'urgent', matchedKeywords: ['BTC', 'SOL'] };
    emitter.emit('push', entry);
    return entry;
  }

  function replayItem(id) {
    const target = items.find(entry => entry.id === id);
    if (!target) return null;
    const evalRes = newsCore.evaluateNewsItem(target, getSettings());
    const matchedKeywords = Array.isArray(evalRes?.matchedKeywords) ? evalRes.matchedKeywords : [];
    const entry = {
      item: { ...target },
      priority: matchedKeywords.length ? 'urgent' : 'normal',
      matchedKeywords,
      forceReplay: true
    };
    emitter.emit('push', entry);
    return entry;
  }

  return {
    on: (...args) => emitter.on(...args),
    off: (...args) => emitter.off(...args),
    start,
    stop,
    reconnect,
    refreshConfig,
    pollFast,
    pollVipChannels,
    syncNow,
    flushPersist,
    ingestItems,
    markRead,
    markAllRead,
    replayItem,
    getStatus,
    getState,
    emitSamplePush
  };
}

module.exports = {
  WS_URL,
  TREE_WS_URL,
  REST_BASE,
  FAST_FEED_URL,
  VIP_CHANNELS,
  FAST_POLL_MS,
  VIP_POLL_MS,
  FALLBACK_POLL_MS,
  FULL_RECONCILE_MS,
  MAX_SEEN_IDS,
  MAX_POPUP_AGE_MS,
  createNewsService
};
