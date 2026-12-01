/* Real-time EVM & Solana smart money wallet trade monitor over public RPC WebSockets + DexScreener metadata. */
const EventEmitter = require('events');
const WebSocket = require('ws');
const caCore = require('../shared/ca-core');
const smartMoneyCore = require('../shared/smart-money-core');

const DEXSCREENER_TOKEN_URL = 'https://api.dexscreener.com/latest/dex/tokens/';
const MAX_EVENTS = 200;
const MAX_SEEN_TX = 4000;
const META_TTL_MS = 5 * 60 * 1000;
const PERSIST_DEBOUNCE_MS = 1500;
const EVM_TOPIC_CHUNK_SIZE = 100;
const SOL_SUB_BATCH_SIZE = 15;
const SOL_SUB_BATCH_DELAY_MS = 250;

function decodeAbiString(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]+$/.test(hex)) return '';
  const raw = hex.slice(2);
  if (raw.length === 64) {
    // Fixed bytes32 string
    return Buffer.from(raw, 'hex').toString('utf8').replace(/\0+$/g, '').trim();
  }
  if (raw.length >= 192) {
    try {
      const offset = parseInt(raw.slice(0, 64), 16) * 2;
      const len = parseInt(raw.slice(offset, offset + 64), 16);
      if (Number.isFinite(len) && len > 0 && len <= 64) {
        const bytesHex = raw.slice(offset + 64, offset + 64 + len * 2);
        return Buffer.from(bytesHex, 'hex').toString('utf8').replace(/\0+$/g, '').trim();
      }
    } catch {}
  }
  return '';
}

function dexChainId(chain) {
  if (chain === 'sol') return 'solana';
  if (chain === 'eth') return 'ethereum';
  return chain;
}

function createSmartMoneyService({
  historyStore,
  getSettings,
  fetcher = (...args) => fetch(...args),
  WebSocketClass = WebSocket,
  now = Date.now,
  offlineMode = false,
  persistDebounceMs = PERSIST_DEBOUNCE_MS,
  txRetryDelaysMs = [0, 450, 1100, 2200],
  heartbeatMs = 25000,
  heartbeatTimeoutMs = 10000
} = {}) {
  const emitter = new EventEmitter();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const saved = historyStore?.read?.() || { events: [], seenKeys: [] };
  let events = Array.isArray(saved.events) ? saved.events.slice(0, MAX_EVENTS) : [];
  const seenKeys = new Set(Array.isArray(saved.seenKeys) ? saved.seenKeys.filter(k => typeof k === 'string' && k) : []);

  let running = false;
  let persistDirty = false;
  let persistTimer = null;
  let lastStatusSig = '';

  const chainWatchers = new Map(); // chain -> { ws, status, addrsSig, wallets, reconnectTimer, pingTimer, attempt, subToWallet, pendingLogs }
  const inFlightKeys = new Set();
  const tokenMetaCache = new Map(); // `${chain}:${token}` -> { at, symbol, name, decimals, priceText, marketCapText }

  function recordSeen(key) {
    seenKeys.delete(key);
    seenKeys.add(key);
    while (seenKeys.size > MAX_SEEN_TX) {
      const oldest = seenKeys.values().next().value;
      if (!oldest) break;
      seenKeys.delete(oldest);
    }
  }

  function flushPersist() {
    clearTimeout(persistTimer);
    persistTimer = null;
    if (!persistDirty) return;
    persistDirty = false;
    historyStore?.write?.({
      events: events.slice(0, MAX_EVENTS),
      seenKeys: Array.from(seenKeys).slice(-MAX_SEEN_TX)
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

  function getEnabledWallets() {
    const s = getSettings?.() || {};
    return smartMoneyCore.sanitizeWallets(s.smartMoneyWallets).filter(w => w.enabled);
  }

  function getStatus() {
    const s = getSettings?.() || {};
    const enabled = s.smartMoneyEnabled !== false;
    const wallets = getEnabledWallets();
    const activeChains = [...new Set(wallets.map(w => w.chain))];
    const chainStatuses = {};
    let connectedChains = 0;
    let hasConnecting = false;
    let hasError = false;

    for (const ch of activeChains) {
      const st = chainWatchers.get(ch)?.status || 'disconnected';
      chainStatuses[ch] = st;
      if (st === 'connected') connectedChains++;
      else if (st === 'connecting') hasConnecting = true;
      else if (st === 'error') hasError = true;
    }

    const wsStatus = !enabled || !wallets.length
      ? 'disconnected'
      : connectedChains > 0
        ? 'connected'
        : hasConnecting
          ? 'connecting'
          : hasError
            ? 'error'
            : 'disconnected';

    return {
      enabled,
      watchedCount: wallets.length,
      activeChains,
      connectedChains,
      wsStatus,
      eventCount: events.length,
      chainStatuses
    };
  }

  function getState() {
    return {
      status: getStatus(),
      events: events.slice(0, MAX_EVENTS)
    };
  }

  function emitStateIfChanged(force = false) {
    const state = getState();
    const sig = JSON.stringify(state.status);
    if (!force && sig === lastStatusSig) return;
    lastStatusSig = sig;
    emitter.emit('state', state);
  }

  async function rpcCall(chain, method, params, { timeoutMs = 6000, retryOnNull = false } = {}) {
    const info = smartMoneyCore.CHAINS[chain];
    const urls = info?.httpUrls || [];
    let lastErr = null;
    let hadNullSuccess = false;

    for (const url of urls) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetcher(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: controller.signal
        });
        if (!res.ok) {
          lastErr = new Error(`HTTP ${res.status}`);
          continue;
        }
        const json = await res.json();
        if (json?.error) {
          lastErr = new Error(json.error.message || 'RPC error');
          continue;
        }
        const result = json?.result ?? null;
        if (result == null && retryOnNull) {
          hadNullSuccess = true;
          continue;
        }
        return result;
      } catch (err) {
        lastErr = err;
      } finally {
        clearTimeout(timer);
      }
    }
    if (hadNullSuccess) return null;
    if (lastErr) throw lastErr;
    return null;
  }

  async function fetchEvmOnChainMeta(chain, tokenAddress) {
    try {
      const [symHex, decHex] = await Promise.all([
        rpcCall(chain, 'eth_call', [{ to: tokenAddress, data: '0x95d89b41' }, 'latest'], { timeoutMs: 3500 }).catch(() => null),
        rpcCall(chain, 'eth_call', [{ to: tokenAddress, data: '0x313ce567' }, 'latest'], { timeoutMs: 3500 }).catch(() => null)
      ]);
      const symbol = decodeAbiString(symHex);
      const decParsed = typeof decHex === 'string' && /^0x[0-9a-fA-F]+$/.test(decHex) ? parseInt(decHex, 16) : NaN;
      const decimals = Number.isFinite(decParsed) && decParsed >= 0 && decParsed <= 36 ? decParsed : 18;
      return { symbol, decimals };
    } catch {
      return { symbol: '', decimals: 18 };
    }
  }

  async function fetchTokenMeta(chain, tokenAddress) {
    const cacheKey = `${chain}:${tokenAddress}`;
    const cached = tokenMetaCache.get(cacheKey);
    if (cached && now() - cached.at < META_TTL_MS) {
      return cached;
    }

    const meta = {
      at: now(),
      symbol: '',
      name: '',
      decimals: chain === 'sol' ? 9 : 18,
      priceText: '',
      marketCapText: ''
    };

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetcher(`${DEXSCREENER_TOKEN_URL}${encodeURIComponent(tokenAddress)}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal
        });
        if (res.ok) {
          const data = await res.json();
          const wantChain = dexChainId(chain);
          const chainPairs = Array.isArray(data?.pairs)
            ? data.pairs.filter(p => String(p?.chainId || '').toLowerCase() === wantChain)
            : [];
          const best = caCore.selectBestPair(chainPairs.length ? chainPairs : data?.pairs, tokenAddress);
          if (best) {
            const snap = caCore.formatCaSnapshot(best, tokenAddress);
            if (snap) {
              meta.symbol = snap.symbol || '';
              meta.name = snap.name || '';
              meta.priceText = snap.priceText || '';
              meta.marketCapText = snap.marketCapText || '';
            }
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {}

    if (smartMoneyCore.CHAINS[chain]?.type === 'evm') {
      const chainMeta = await fetchEvmOnChainMeta(chain, tokenAddress);
      if (!meta.symbol && chainMeta.symbol) meta.symbol = chainMeta.symbol;
      meta.decimals = chainMeta.decimals;
    }

    if (tokenMetaCache.size > 300) {
      const oldest = tokenMetaCache.keys().next().value;
      if (oldest) tokenMetaCache.delete(oldest);
    }
    tokenMetaCache.set(cacheKey, meta);
    return meta;
  }

  function pushSwapEvent(swap, wallet, meta) {
    const chainInfo = smartMoneyCore.CHAINS[swap.chain];
    const tokenAmountNum = swap.tokenAmount != null
      ? swap.tokenAmount
      : smartMoneyCore.formatBigUnits(BigInt(swap.rawTokenAmount || '0'), meta?.decimals ?? 18);

    const tokenAmountText = smartMoneyCore.formatTokenAmount(tokenAmountNum);
    const quoteAmountText = swap.quoteAmount > 0 ? smartMoneyCore.formatTokenAmount(swap.quoteAmount) : '';

    const evt = {
      id: `${swap.chain}:${swap.txHash}:${wallet.address}`,
      chain: swap.chain,
      chainName: chainInfo?.name || swap.chain.toUpperCase(),
      side: swap.side,
      walletId: wallet.id,
      walletAddress: wallet.address,
      walletLabel: wallet.label,
      walletColor: wallet.color,
      walletSound: wallet.sound || '',
      tokenAddress: swap.tokenAddress,
      tokenSymbol: meta?.symbol || smartMoneyCore.shortAddress(swap.tokenAddress),
      tokenName: meta?.name || '',
      tokenAmountText,
      quoteSymbol: swap.quoteSymbol || chainInfo?.nativeSymbol || '',
      quoteAmountText,
      priceText: meta?.priceText || '',
      marketCapText: meta?.marketCapText || '',
      txHash: swap.txHash,
      gmgnUrl: smartMoneyCore.gmgnTokenUrl(swap.chain, swap.tokenAddress),
      explorerUrl: smartMoneyCore.txExplorerUrl(swap.chain, swap.txHash),
      timestampMs: swap.timestampMs || now()
    };

    events.unshift(evt);
    events = events.slice(0, MAX_EVENTS);

    // Emit live popup BEFORE synchronous persistence
    emitter.emit('event', evt);
    schedulePersist();
    emitStateIfChanged(true);
    return evt;
  }

  async function processEvmTx(chain, txHash, matchedWalletAddrs) {
    if (!running || offlineMode || !txHash) return;
    const targets = matchedWalletAddrs.filter(addr => {
      const key = `${chain}:${txHash.toLowerCase()}:${addr}`;
      return !seenKeys.has(key) && !inFlightKeys.has(key);
    });
    if (!targets.length) return;

    for (const addr of targets) inFlightKeys.add(`${chain}:${txHash.toLowerCase()}:${addr}`);

    try {
      let receipt = null;
      let tx = null;
      for (const delay of txRetryDelaysMs) {
        if (delay > 0) {
          await sleep(delay);
          if (!running) return;
        }
        const [nextReceipt, nextTx] = await Promise.all([
          receipt ? Promise.resolve(receipt) : rpcCall(chain, 'eth_getTransactionReceipt', [txHash], { retryOnNull: true }).catch(() => null),
          tx ? Promise.resolve(tx) : rpcCall(chain, 'eth_getTransactionByHash', [txHash], { retryOnNull: true }).catch(() => null)
        ]);
        if (nextReceipt) receipt = nextReceipt;
        if (nextTx) tx = nextTx;
        if (receipt && tx) break;
      }
      if (!running || !receipt || !tx) return;

      const walletMap = chainWatchers.get(chain)?.walletMap;
      const latestWallets = walletMap ? null : getEnabledWallets().filter(w => w.chain === chain);
      for (const addr of targets) {
        const key = `${chain}:${txHash.toLowerCase()}:${addr}`;
        recordSeen(key);
        const wallet = walletMap ? walletMap.get(addr) : latestWallets.find(w => w.address === addr);
        if (!wallet) continue;
        const swap = smartMoneyCore.parseEvmReceiptSwap({ chain, walletAddress: addr, tx, receipt });
        if (!swap) continue;
        const meta = await fetchTokenMeta(chain, swap.tokenAddress);
        if (!running) return;
        pushSwapEvent(swap, wallet, meta);
      }
      schedulePersist();
    } finally {
      for (const addr of targets) inFlightKeys.delete(`${chain}:${txHash.toLowerCase()}:${addr}`);
    }
  }

  async function processSolanaTx(signature, walletAddr) {
    if (!running || offlineMode || !signature || !walletAddr) return;
    const key = `sol:${signature}:${walletAddr}`;
    if (seenKeys.has(key) || inFlightKeys.has(key)) return;
    inFlightKeys.add(key);

    try {
      let tx = null;
      for (const delay of txRetryDelaysMs) {
        if (delay > 0) {
          await sleep(delay);
          if (!running) return;
        }
        try {
          tx = await rpcCall('sol', 'getTransaction', [
            signature,
            { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }
          ], { retryOnNull: true });
        } catch {
          tx = await rpcCall('sol', 'getTransaction', [
            signature,
            { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }
          ], { retryOnNull: true }).catch(() => null);
        }
        if (tx) break;
      }

      if (!running || !tx) return;

      const wallet = chainWatchers.get('sol')?.walletMap?.get(walletAddr)
        || getEnabledWallets().find(w => w.chain === 'sol' && w.address === walletAddr);
      if (!wallet) return;

      recordSeen(key);
      const swap = smartMoneyCore.parseSolanaTxSwap({ walletAddress: walletAddr, tx, signature });
      if (!swap) {
        schedulePersist();
        return;
      }

      const meta = await fetchTokenMeta('sol', swap.tokenAddress);
      if (!running) return;
      pushSwapEvent(swap, wallet, meta);
    } finally {
      inFlightKeys.delete(key);
    }
  }

  function destroyWatcher(chain) {
    const w = chainWatchers.get(chain);
    if (!w) return;
    clearTimeout(w.reconnectTimer);
    clearTimeout(w.subTimer);
    clearTimeout(w.pongTimer);
    clearInterval(w.pingTimer);
    w.reconnectTimer = null;
    w.subTimer = null;
    w.pongTimer = null;
    w.pingTimer = null;
    if (w.ws) {
      const sock = w.ws;
      w.ws = null;
      try { sock.terminate(); } catch {}
    }
    chainWatchers.delete(chain);
  }

  function scheduleChainReconnect(chain) {
    const w = chainWatchers.get(chain);
    if (!w || !running || offlineMode) return;
    clearTimeout(w.reconnectTimer);
    const delay = Math.min(60000, 2000 * Math.pow(2, w.attempt));
    w.attempt = Math.min(w.attempt + 1, 5);
    const jitter = Math.round(Math.random() * 500);
    w.reconnectTimer = setTimeout(() => {
      if (running && chainWatchers.get(chain) === w) {
        connectChainWatcher(chain);
      }
    }, delay + jitter);
  }

  function connectChainWatcher(chain) {
    const w = chainWatchers.get(chain);
    if (!w || !running || offlineMode || !w.wallets.length) return;
    if (w.ws && (w.ws.readyState === WebSocketClass.OPEN || w.ws.readyState === WebSocketClass.CONNECTING)) return;

    clearTimeout(w.reconnectTimer);
    clearTimeout(w.subTimer);
    clearTimeout(w.pongTimer);
    clearInterval(w.pingTimer);
    w.reconnectTimer = null;
    w.subTimer = null;
    w.pongTimer = null;
    w.pingTimer = null;

    const info = smartMoneyCore.CHAINS[chain];
    const wsUrls = info?.wsUrls || [];
    if (!wsUrls.length) return;
    const wsUrl = wsUrls[w.attempt % wsUrls.length];

    w.status = 'connecting';
    emitStateIfChanged();

    let socket;
    try {
      socket = new WebSocketClass(wsUrl, { handshakeTimeout: 10000 });
    } catch {
      w.status = 'error';
      emitStateIfChanged();
      scheduleChainReconnect(chain);
      return;
    }
    w.ws = socket;
    w.subToWallet.clear();
    w.pendingSolSubs.clear();
    w.pendingEvmSubs.clear();

    const startHeartbeat = (pingId, method, params) => {
      w.pingTimer = setInterval(() => {
        if (w.ws !== socket || !running) return;
        if (socket.readyState === WebSocketClass.OPEN) {
          try {
            socket.send(JSON.stringify(params !== undefined
              ? { jsonrpc: '2.0', id: pingId, method, params }
              : { jsonrpc: '2.0', id: pingId, method }));
          } catch {
            try { socket.terminate(); } catch {}
            return;
          }
          if (!w.pongTimer) {
            w.pongTimer = setTimeout(() => {
              w.pongTimer = null;
              if (w.ws === socket) {
                w.status = 'error';
                emitStateIfChanged();
                try { socket.terminate(); } catch {}
              }
            }, heartbeatTimeoutMs);
          }
        }
      }, heartbeatMs);
    };

    socket.on('open', () => {
      if (w.ws !== socket || !running) return;
      w.attempt = 0;
      w.status = 'connected';
      emitStateIfChanged();

      if (info.type === 'evm') {
        const topics = w.wallets.map(item => smartMoneyCore.padAddressTopic(item.address)).filter(Boolean);
        for (let i = 0; i < topics.length; i += EVM_TOPIC_CHUNK_SIZE) {
          const chunk = topics.slice(i, i + EVM_TOPIC_CHUNK_SIZE);
          const chunkIdx = Math.floor(i / EVM_TOPIC_CHUNK_SIZE);
          const idIn = chunkIdx * 2 + 1;
          const idOut = chunkIdx * 2 + 2;
          w.pendingEvmSubs.add(idIn);
          w.pendingEvmSubs.add(idOut);
          try {
            socket.send(JSON.stringify({
              jsonrpc: '2.0',
              id: idIn,
              method: 'eth_subscribe',
              params: ['logs', { topics: [smartMoneyCore.TRANSFER_TOPIC, null, chunk] }]
            }));
            socket.send(JSON.stringify({
              jsonrpc: '2.0',
              id: idOut,
              method: 'eth_subscribe',
              params: ['logs', { topics: [smartMoneyCore.TRANSFER_TOPIC, chunk, null] }]
            }));
          } catch {}
        }
        startHeartbeat(9999, 'eth_blockNumber', []);
      } else {
        const sendSolBatch = offset => {
          w.subTimer = null;
          if (w.ws !== socket || !running || socket.readyState !== WebSocketClass.OPEN) return;
          const end = Math.min(offset + SOL_SUB_BATCH_SIZE, w.wallets.length);
          for (let idx = offset; idx < end; idx++) {
            const item = w.wallets[idx];
            const reqId = 100 + idx;
            w.pendingSolSubs.set(reqId, item.address);
            try {
              socket.send(JSON.stringify({
                jsonrpc: '2.0',
                id: reqId,
                method: 'logsSubscribe',
                params: [{ mentions: [item.address] }, { commitment: 'confirmed' }]
              }));
            } catch {}
          }
          if (end < w.wallets.length) {
            w.subTimer = setTimeout(() => sendSolBatch(end), SOL_SUB_BATCH_DELAY_MS);
          }
        };
        sendSolBatch(0);
        startHeartbeat(99999, 'getHealth');
      }
    });

    socket.on('message', rawData => {
      if (w.ws !== socket || !running) return;
      clearTimeout(w.pongTimer);
      w.pongTimer = null;
      let msg;
      try {
        msg = JSON.parse(typeof rawData === 'string' ? rawData : rawData.toString('utf8'));
      } catch {
        return;
      }

      if (info.type === 'evm') {
        if (msg?.id && w.pendingEvmSubs.has(msg.id)) {
          w.pendingEvmSubs.delete(msg.id);
          if (msg.error) {
            w.status = 'error';
            emitStateIfChanged();
            try { socket.terminate(); } catch {}
          }
          return;
        }
        if (msg?.method === 'eth_subscription' && msg?.params?.result) {
          const log = msg.params.result;
          const from = smartMoneyCore.topicToAddress(log.topics?.[1]);
          const to = smartMoneyCore.topicToAddress(log.topics?.[2]);
          const walletMap = w.walletMap;
          const matched = [];
          if (from && walletMap.has(from)) matched.push(from);
          if (to && walletMap.has(to) && to !== from) matched.push(to);
          if (matched.length && log.transactionHash) {
            processEvmTx(chain, log.transactionHash, matched).catch(() => {});
          }
        }
      } else {
        if (msg?.id && w.pendingSolSubs.has(msg.id)) {
          const addr = w.pendingSolSubs.get(msg.id);
          w.pendingSolSubs.delete(msg.id);
          if (msg.result != null) {
            w.subToWallet.set(msg.result, addr);
          }
          return;
        }
        if (msg?.method === 'logsNotification' && msg?.params?.result) {
          const subId = msg.params.subscription;
          const val = msg.params.result.value;
          const addr = w.subToWallet.get(subId);
          if (addr && val?.signature && !val.err) {
            processSolanaTx(val.signature, addr).catch(() => {});
          }
        }
      }
    });

    socket.on('error', () => {
      if (w.ws !== socket) return;
      w.status = 'error';
      emitStateIfChanged();
    });

    socket.on('close', () => {
      if (w.ws !== socket) return;
      w.ws = null;
      clearTimeout(w.subTimer);
      clearTimeout(w.pongTimer);
      clearInterval(w.pingTimer);
      w.subTimer = null;
      w.pongTimer = null;
      w.pingTimer = null;
      w.status = 'disconnected';
      emitStateIfChanged();
      if (running && !offlineMode && w.wallets.length) {
        scheduleChainReconnect(chain);
      }
    });
  }

  function syncChainWatchers() {
    const s = getSettings?.() || {};
    const enabled = s.smartMoneyEnabled !== false;
    if (!running || offlineMode || !enabled) {
      for (const ch of [...chainWatchers.keys()]) {
        destroyWatcher(ch);
      }
      emitStateIfChanged(true);
      return;
    }

    const grouped = new Map();
    for (const wallet of getEnabledWallets()) {
      if (!grouped.has(wallet.chain)) grouped.set(wallet.chain, []);
      grouped.get(wallet.chain).push(wallet);
    }

    for (const ch of [...chainWatchers.keys()]) {
      if (!grouped.has(ch)) {
        destroyWatcher(ch);
      }
    }

    for (const [chain, wallets] of grouped.entries()) {
      const addrsSig = wallets.map(w => w.address).sort().join(',');
      const walletMap = new Map(wallets.map(x => [x.address, x]));
      const existing = chainWatchers.get(chain);
      if (existing && existing.addrsSig === addrsSig) {
        existing.wallets = wallets;
        existing.walletMap = walletMap;
        if (!existing.ws && !existing.reconnectTimer) {
          connectChainWatcher(chain);
        }
        continue;
      }
      if (existing) destroyWatcher(chain);
      chainWatchers.set(chain, {
        ws: null,
        status: 'disconnected',
        addrsSig,
        wallets,
        walletMap,
        reconnectTimer: null,
        subTimer: null,
        pongTimer: null,
        pingTimer: null,
        attempt: 0,
        subToWallet: new Map(),
        pendingSolSubs: new Map(),
        pendingEvmSubs: new Set()
      });
      connectChainWatcher(chain);
    }

    emitStateIfChanged(true);
  }

  function start() {
    if (running) return;
    running = true;
    syncChainWatchers();
  }

  function stop() {
    running = false;
    for (const ch of [...chainWatchers.keys()]) {
      destroyWatcher(ch);
    }
    inFlightKeys.clear();
    flushPersist();
    emitStateIfChanged(true);
  }

  function refreshConfig() {
    if (!running) {
      emitStateIfChanged(true);
      return;
    }
    syncChainWatchers();
  }

  function reconnect() {
    if (!running || offlineMode) return;
    for (const ch of [...chainWatchers.keys()]) {
      destroyWatcher(ch);
    }
    syncChainWatchers();
  }

  function clearEvents() {
    events = [];
    persistDirty = true;
    flushPersist();
    emitStateIfChanged(true);
    return getState();
  }

  function emitSampleEvent(side = 'buy') {
    const cleanSide = side === 'sell' ? 'sell' : 'buy';
    const wallets = smartMoneyCore.sanitizeWallets(getSettings?.()?.smartMoneyWallets);
    const chosen = wallets[0] || {
      id: 'demo-wallet',
      chain: 'bsc',
      address: '0x000000000000000000000000000000000000dead',
      label: '榜一聪明钱',
      color: '#e11d48'
    };
    const isSol = chosen.chain === 'sol';
    const chain = chosen.chain;
    const tokenAddress = isSol
      ? 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
      : '0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82';
    const evt = {
      id: `demo-${cleanSide}-${now()}-${Math.random().toString(36).slice(2, 7)}`,
      demo: true,
      chain,
      chainName: smartMoneyCore.CHAINS[chain]?.name || 'BSC',
      side: cleanSide,
      walletId: chosen.id,
      walletAddress: chosen.address,
      walletLabel: chosen.label,
      walletColor: chosen.color,
      walletSound: chosen.sound || '',
      tokenAddress,
      tokenSymbol: isSol ? 'JUP' : 'CAKE',
      tokenName: isSol ? 'Jupiter' : 'PancakeSwap',
      tokenAmountText: isSol ? '12.5K' : '8.42K',
      quoteSymbol: isSol ? 'SOL' : (smartMoneyCore.CHAINS[chain]?.nativeSymbol || 'BNB'),
      quoteAmountText: isSol ? '18.5' : '6.2',
      priceText: isSol ? '$0.842' : '$2.31',
      marketCapText: isSol ? '$1.14B' : '$680M',
      txHash: 'demo-tx',
      gmgnUrl: smartMoneyCore.gmgnTokenUrl(chain, tokenAddress),
      explorerUrl: '',
      timestampMs: now()
    };
    emitter.emit('event', evt);
    return evt;
  }

  return {
    on: (...args) => emitter.on(...args),
    off: (...args) => emitter.off(...args),
    start,
    stop,
    reconnect,
    refreshConfig,
    clearEvents,
    emitSampleEvent,
    processEvmTx,
    processSolanaTx,
    getStatus,
    getState
  };
}

module.exports = {
  createSmartMoneyService
};
