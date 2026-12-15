/* Real-time EVM & Solana smart money wallet trade monitor over public RPC WebSockets + DexScreener metadata. */
const EventEmitter = require('events');
const WebSocket = require('ws');
const caCore = require('../shared/ca-core');
const smartMoneyCore = require('../shared/smart-money-core');
const { createQuotePriceService } = require('./quote-price-service');

const DEXSCREENER_TOKEN_URL = 'https://api.dexscreener.com/latest/dex/tokens/';
const MAX_EVENTS = 200;
const MAX_SEEN_TX = 4000;
const META_TTL_MS = 5 * 60 * 1000;
const INNER_POOL_META_TTL_MS = 15 * 1000;
const PERSIST_DEBOUNCE_MS = 1500;
const EVM_TOPIC_CHUNK_SIZE = 100;
const SOL_SUB_BATCH_SIZE = 15;
const SOL_SUB_BATCH_DELAY_MS = 250;

function decodeAbiUint256(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]+$/.test(hex)) return 0n;
  try {
    return BigInt(hex);
  } catch {
    return 0n;
  }
}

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
  txRetryDelaysMs = [0, 400, 900, 1800, 3200],
  heartbeatMs = 25000,
  heartbeatTimeoutMs = 10000,
  rotateIntervalMs = 15 * 60 * 1000,
  rotateOverlapMs = 1500,
  subAckTimeoutMs = 10000,
  skewThreshold = 12,
  skewCooldownMs = 60 * 1000,
  quotePriceService = null
} = {}) {
  const emitter = new EventEmitter();
  const quotePrices = quotePriceService || createQuotePriceService({ fetcher, now });
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const saved = historyStore?.read?.() || { events: [], seenKeys: [] };
  let events = Array.isArray(saved.events) ? saved.events.slice(0, MAX_EVENTS) : [];
  const seenKeys = new Set(Array.isArray(saved.seenKeys) ? saved.seenKeys.filter(k => typeof k === 'string' && k) : []);

  let running = false;
  let persistDirty = false;
  let persistTimer = null;
  let lastStatusSig = '';
  let sampleChainIdx = 0;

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

  function getActiveEvmChains() {
    const s = getSettings?.() || {};
    return smartMoneyCore.sanitizeEvmChains(s.smartMoneyEvmChains);
  }

  function getStatus() {
    const s = getSettings?.() || {};
    const enabled = s.smartMoneyEnabled !== false;
    const wallets = getEnabledWallets();
    const hasEvm = wallets.some(w => w.chain !== 'sol');
    const hasSol = wallets.some(w => w.chain === 'sol');
    const activeChains = [
      ...(hasEvm ? getActiveEvmChains() : []),
      ...(hasSol ? ['sol'] : [])
    ];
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
      const [symHex, nameHex, decHex, supplyHex] = await Promise.all([
        rpcCall(chain, 'eth_call', [{ to: tokenAddress, data: '0x95d89b41' }, 'latest'], { timeoutMs: 3500 }).catch(() => null),
        rpcCall(chain, 'eth_call', [{ to: tokenAddress, data: '0x06fdde03' }, 'latest'], { timeoutMs: 3500 }).catch(() => null),
        rpcCall(chain, 'eth_call', [{ to: tokenAddress, data: '0x313ce567' }, 'latest'], { timeoutMs: 3500 }).catch(() => null),
        rpcCall(chain, 'eth_call', [{ to: tokenAddress, data: '0x18160ddd' }, 'latest'], { timeoutMs: 3500 }).catch(() => null)
      ]);
      const symbol = decodeAbiString(symHex);
      const name = decodeAbiString(nameHex);
      const decParsed = typeof decHex === 'string' && /^0x[0-9a-fA-F]+$/.test(decHex) ? parseInt(decHex, 16) : NaN;
      const decimals = Number.isFinite(decParsed) && decParsed >= 0 && decParsed <= 36 ? decParsed : 18;
      const rawSupply = decodeAbiUint256(supplyHex);
      const totalSupply = rawSupply > 0n ? smartMoneyCore.formatBigUnits(rawSupply, decimals) : 0;
      return { symbol, name, decimals, totalSupply };
    } catch {
      return { symbol: '', name: '', decimals: 18, totalSupply: 0 };
    }
  }

  async function fetchSolanaTokenSupply(tokenAddress) {
    try {
      const res = await rpcCall('sol', 'getTokenSupply', [tokenAddress], { timeoutMs: 3500 }).catch(() => null);
      const val = res?.value;
      if (!val) return { totalSupply: 0, decimals: null };
      const decimals = Number.isFinite(val.decimals) ? val.decimals : null;
      let totalSupply = 0;
      if (val.uiAmountString != null && Number(val.uiAmountString) > 0) {
        totalSupply = Number(val.uiAmountString);
      } else if (typeof val.uiAmount === 'number' && val.uiAmount > 0) {
        totalSupply = val.uiAmount;
      } else if (val.amount != null && decimals != null) {
        totalSupply = smartMoneyCore.formatBigUnits(BigInt(val.amount), decimals);
      }
      return {
        totalSupply: Number.isFinite(totalSupply) && totalSupply > 0 ? totalSupply : 0,
        decimals
      };
    } catch {
      return { totalSupply: 0, decimals: null };
    }
  }

  async function fetchTokenMeta(chain, tokenAddress) {
    const cacheKey = `${chain}:${tokenAddress}`;
    const cached = tokenMetaCache.get(cacheKey);
    const cacheTtl = cached?.marketCapUsd > 0 ? META_TTL_MS : INNER_POOL_META_TTL_MS;
    if (cached && now() - cached.at < cacheTtl) {
      return cached;
    }

    const meta = {
      at: now(),
      symbol: '',
      name: '',
      decimals: chain === 'sol' ? 9 : 18,
      totalSupply: 0,
      priceUsd: 0,
      marketCapUsd: 0,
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
              meta.priceUsd = snap.priceUsd > 0 ? snap.priceUsd : 0;
              meta.marketCapUsd = snap.marketCapUsd > 0 ? snap.marketCapUsd : 0;
              meta.priceText = snap.priceUsd > 0 ? snap.priceText : '';
              meta.marketCapText = snap.marketCapUsd > 0 ? snap.marketCapText : '';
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
      if (!meta.name && chainMeta.name) meta.name = chainMeta.name;
      meta.decimals = chainMeta.decimals;
      if (chainMeta.totalSupply > 0) meta.totalSupply = chainMeta.totalSupply;
    } else if (chain === 'sol' && (meta.marketCapUsd <= 0 || meta.priceUsd <= 0)) {
      const solSup = await fetchSolanaTokenSupply(tokenAddress);
      if (solSup.totalSupply > 0) meta.totalSupply = solSup.totalSupply;
      if (solSup.decimals != null) meta.decimals = solSup.decimals;
    }

    if (tokenMetaCache.size > 300) {
      const oldest = tokenMetaCache.keys().next().value;
      if (oldest) tokenMetaCache.delete(oldest);
    }
    tokenMetaCache.set(cacheKey, meta);
    return meta;
  }

  async function resolveSwapMeta(swap, baseMeta) {
    const meta = { ...(baseMeta || {}) };
    const tokenAmountNum = swap.tokenAmount != null
      ? swap.tokenAmount
      : smartMoneyCore.formatBigUnits(BigInt(swap.rawTokenAmount || '0'), meta.decimals ?? 18);

    if ((meta.marketCapUsd <= 0 || meta.priceUsd <= 0) && (!offlineMode || swap.quoteSymbol)) {
      const chainInfo = smartMoneyCore.CHAINS[swap.chain];
      const quoteUsdPrice = await quotePrices.getUsdPrice(swap.quoteSymbol || chainInfo?.nativeSymbol).catch(() => 0);
      const val = smartMoneyCore.estimateSwapValuation({
        dexPriceUsd: meta.priceUsd,
        dexMarketCapUsd: meta.marketCapUsd,
        tokenAmount: tokenAmountNum,
        totalSupply: meta.totalSupply,
        quoteAmount: swap.quoteAmount,
        quoteUsdPrice,
        spotPriceQuote: swap.spotPriceQuote
      });
      if (val.priceUsd > 0 && meta.priceUsd <= 0) {
        meta.priceUsd = val.priceUsd;
        meta.priceText = caCore.formatUsdPrice(val.priceUsd);
      }
      if (val.marketCapUsd > 0 && meta.marketCapUsd <= 0) {
        meta.marketCapUsd = val.marketCapUsd;
        meta.marketCapText = caCore.formatCompactUsd(val.marketCapUsd);
      }
    }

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
      launchpad: swap.launchpad || '',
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
      priceText: meta?.priceText && meta.priceText !== '-' ? meta.priceText : '',
      marketCapText: meta?.marketCapText && meta.marketCapText !== '-' ? meta.marketCapText : '',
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
      const latestWallets = walletMap ? null : getEnabledWallets().filter(w => w.chain !== 'sol');
      for (const addr of targets) {
        const key = `${chain}:${txHash.toLowerCase()}:${addr}`;
        recordSeen(key);
        const wallet = walletMap ? walletMap.get(addr) : latestWallets.find(w => w.address === addr);
        if (!wallet) continue;
        const swap = smartMoneyCore.parseEvmReceiptSwap({ chain, walletAddress: addr, tx, receipt });
        if (!swap) continue;
        const meta = await resolveSwapMeta(swap, await fetchTokenMeta(chain, swap.tokenAddress));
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

      const meta = await resolveSwapMeta(swap, await fetchTokenMeta('sol', swap.tokenAddress));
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
    clearTimeout(w.subAckTimer);
    clearTimeout(w.overlapTimer);
    clearInterval(w.pingTimer);
    clearInterval(w.rotateTimer);
    w.reconnectTimer = null;
    w.subTimer = null;
    w.pongTimer = null;
    w.subAckTimer = null;
    w.overlapTimer = null;
    w.pingTimer = null;
    w.rotateTimer = null;
    if (w.rotatingWs) {
      const rotSock = w.rotatingWs;
      w.rotatingWs = null;
      clearTimeout(w.rotatingAckTimer);
      w.rotatingAckTimer = null;
      try { rotSock.terminate(); } catch {}
    }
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

  function attachHeartbeat(w, socket, pingId, method, params) {
    clearTimeout(w.pongTimer);
    clearInterval(w.pingTimer);
    w.pongTimer = null;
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
  }

  function dispatchChainSubscriptions(info, w, socket, state) {
    if (info.type === 'evm') {
      const topics = w.wallets.map(item => smartMoneyCore.padAddressTopic(item.address)).filter(Boolean);
      for (let i = 0; i < topics.length; i += EVM_TOPIC_CHUNK_SIZE) {
        const chunk = topics.slice(i, i + EVM_TOPIC_CHUNK_SIZE);
        const chunkIdx = Math.floor(i / EVM_TOPIC_CHUNK_SIZE);
        const idIn = chunkIdx * 2 + 1;
        const idOut = chunkIdx * 2 + 2;
        state.pendingEvmSubs.set(idIn, 'in');
        state.pendingEvmSubs.set(idOut, 'out');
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
      return { isSolComplete: () => true };
    }

    let solBatchDone = false;
    const sendSolBatch = offset => {
      state.subTimer = null;
      if (!running || socket.readyState !== WebSocketClass.OPEN) return;
      if (state.isRotation ? w.rotatingWs !== socket : w.ws !== socket) return;
      const end = Math.min(offset + SOL_SUB_BATCH_SIZE, w.wallets.length);
      for (let idx = offset; idx < end; idx++) {
        const item = w.wallets[idx];
        const reqId = 100 + idx;
        state.pendingSolSubs.set(reqId, item.address);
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
        state.subTimer = setTimeout(() => sendSolBatch(end), SOL_SUB_BATCH_DELAY_MS);
      } else {
        solBatchDone = true;
      }
    };
    sendSolBatch(0);
    return { isSolComplete: () => solBatchDone };
  }

  function processChainSocketMessage(chain, w, info, state, rawData, isPrimarySocket, onAllSubsAcked) {
    let msg;
    try {
      msg = JSON.parse(typeof rawData === 'string' ? rawData : rawData.toString('utf8'));
    } catch {
      return;
    }

    if (info.type === 'evm') {
      if (msg?.id && state.pendingEvmSubs.has(msg.id)) {
        const dir = state.pendingEvmSubs.get(msg.id);
        state.pendingEvmSubs.delete(msg.id);
        if (msg.error) {
          state.onSubError();
          return;
        }
        if (msg.result != null) {
          state.evmSubDir.set(msg.result, dir);
        }
        if (state.pendingEvmSubs.size === 0) {
          state.clearAckTimer();
          onAllSubsAcked?.();
        }
        return;
      }
      if (msg?.method === 'eth_subscription' && msg?.params?.result) {
        const subId = msg.params.subscription;
        if (isPrimarySocket()) {
          const dir = state.evmSubDir.get(subId);
          if (dir === 'out') {
            w.consecutiveOutOnly = (w.consecutiveOutOnly || 0) + 1;
            w.consecutiveInOnly = 0;
          } else if (dir === 'in') {
            w.consecutiveInOnly = (w.consecutiveInOnly || 0) + 1;
            w.consecutiveOutOnly = 0;
          }
          if (
            w.wallets.length > 0 &&
            skewThreshold > 0 &&
            (w.consecutiveOutOnly >= skewThreshold || w.consecutiveInOnly >= skewThreshold * 2) &&
            now() - (w.lastRotatedAt || 0) >= skewCooldownMs
          ) {
            w.consecutiveOutOnly = 0;
            w.consecutiveInOnly = 0;
            rotateChainWatcher(chain);
          }
        }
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
      return;
    }

    if (msg?.id && state.pendingSolSubs.has(msg.id)) {
      const addr = state.pendingSolSubs.get(msg.id);
      state.pendingSolSubs.delete(msg.id);
      if (msg.result != null) {
        state.subToWallet.set(msg.result, addr);
      }
      if (state.isSolComplete?.() && state.pendingSolSubs.size === 0) {
        state.clearAckTimer();
        onAllSubsAcked?.();
      }
      return;
    }
    if (msg?.method === 'logsNotification' && msg?.params?.result) {
      const subId = msg.params.subscription;
      const val = msg.params.result.value;
      const addr = state.subToWallet.get(subId);
      if (addr && val?.signature && !val.err) {
        processSolanaTx(val.signature, addr).catch(() => {});
      }
    }
  }

  function rotateChainWatcher(chain) {
    const w = chainWatchers.get(chain);
    if (!w || !running || offlineMode || !w.wallets.length) return;
    if (!w.ws || w.ws.readyState !== WebSocketClass.OPEN) return;
    if (w.rotatingWs) return;

    const info = smartMoneyCore.CHAINS[chain];
    const wsUrls = info?.wsUrls || [];
    if (!wsUrls.length) return;
    const wsUrl = wsUrls[0];

    let nextWs;
    try {
      nextWs = new WebSocketClass(wsUrl, { handshakeTimeout: 10000 });
    } catch {
      return;
    }

    w.rotatingWs = nextWs;
    let promoted = false;
    const rotState = {
      isRotation: true,
      subToWallet: new Map(),
      evmSubDir: new Map(),
      pendingSolSubs: new Map(),
      pendingEvmSubs: new Map(),
      subTimer: null,
      isSolComplete: () => true,
      clearAckTimer: () => {
        clearTimeout(w.rotatingAckTimer);
        w.rotatingAckTimer = null;
      },
      onSubError: () => abortRotation()
    };

    const abortRotation = () => {
      if (promoted) return;
      clearTimeout(rotState.subTimer);
      rotState.subTimer = null;
      rotState.clearAckTimer();
      if (w.rotatingWs === nextWs) w.rotatingWs = null;
      try { nextWs.terminate(); } catch {}
    };

    const promoteRotation = () => {
      if (promoted || w.rotatingWs !== nextWs || !running || chainWatchers.get(chain) !== w) return;
      promoted = true;
      rotState.clearAckTimer();
      clearTimeout(w.subTimer);
      clearTimeout(w.subAckTimer);
      clearTimeout(w.overlapTimer);
      w.subTimer = null;
      w.subAckTimer = null;

      const oldWs = w.ws;
      w.ws = nextWs;
      w.rotatingWs = null;
      w.subToWallet = rotState.subToWallet;
      w.evmSubDir = rotState.evmSubDir;
      w.pendingSolSubs = rotState.pendingSolSubs;
      w.pendingEvmSubs = rotState.pendingEvmSubs;
      w.lastRotatedAt = now();
      w.consecutiveOutOnly = 0;
      w.consecutiveInOnly = 0;
      w.status = 'connected';
      emitStateIfChanged();

      if (info.type === 'evm') {
        attachHeartbeat(w, nextWs, 9999, 'eth_blockNumber', []);
      } else {
        attachHeartbeat(w, nextWs, 99999, 'getHealth');
      }

      if (oldWs && oldWs !== nextWs) {
        w.overlapTimer = setTimeout(() => {
          w.overlapTimer = null;
          try { oldWs.terminate(); } catch {}
        }, rotateOverlapMs);
      }
    };

    nextWs.on('open', () => {
      if (w.rotatingWs !== nextWs || !running || chainWatchers.get(chain) !== w) {
        abortRotation();
        return;
      }
      const ctrl = dispatchChainSubscriptions(info, w, nextWs, rotState);
      rotState.isSolComplete = ctrl.isSolComplete;
      if (subAckTimeoutMs > 0) {
        clearTimeout(w.rotatingAckTimer);
        w.rotatingAckTimer = setTimeout(() => {
          w.rotatingAckTimer = null;
          if (!promoted && w.rotatingWs === nextWs) {
            const pendingCount = info.type === 'evm' ? rotState.pendingEvmSubs.size : rotState.pendingSolSubs.size;
            if (pendingCount > 0 || !rotState.isSolComplete()) abortRotation();
          }
        }, subAckTimeoutMs);
      }
    });

    nextWs.on('message', rawData => {
      if (!running || chainWatchers.get(chain) !== w) return;
      if (w.ws === nextWs) {
        clearTimeout(w.pongTimer);
        w.pongTimer = null;
      } else if (w.rotatingWs !== nextWs) {
        return;
      }
      processChainSocketMessage(
        chain,
        w,
        info,
        w.ws === nextWs ? w : rotState,
        rawData,
        () => w.ws === nextWs,
        promoteRotation
      );
    });

    nextWs.on('error', () => {
      if (!promoted) {
        abortRotation();
      } else if (w.ws === nextWs) {
        w.status = 'error';
        emitStateIfChanged();
      }
    });

    nextWs.on('close', () => {
      if (!promoted) {
        abortRotation();
        return;
      }
      if (w.ws !== nextWs) return;
      w.ws = null;
      clearTimeout(w.subTimer);
      clearTimeout(w.pongTimer);
      clearTimeout(w.subAckTimer);
      clearInterval(w.pingTimer);
      clearInterval(w.rotateTimer);
      w.subTimer = null;
      w.pongTimer = null;
      w.subAckTimer = null;
      w.pingTimer = null;
      w.rotateTimer = null;
      w.status = 'disconnected';
      emitStateIfChanged();
      if (running && !offlineMode && w.wallets.length) {
        scheduleChainReconnect(chain);
      }
    });
  }

  function connectChainWatcher(chain) {
    const w = chainWatchers.get(chain);
    if (!w || !running || offlineMode || !w.wallets.length) return;
    if (w.ws && (w.ws.readyState === WebSocketClass.OPEN || w.ws.readyState === WebSocketClass.CONNECTING)) return;

    clearTimeout(w.reconnectTimer);
    clearTimeout(w.subTimer);
    clearTimeout(w.pongTimer);
    clearTimeout(w.subAckTimer);
    clearInterval(w.pingTimer);
    clearInterval(w.rotateTimer);
    w.reconnectTimer = null;
    w.subTimer = null;
    w.pongTimer = null;
    w.subAckTimer = null;
    w.pingTimer = null;
    w.rotateTimer = null;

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
    w.evmSubDir.clear();
    w.pendingSolSubs.clear();
    w.pendingEvmSubs.clear();

    const primaryState = {
      isRotation: false,
      get subToWallet() { return w.subToWallet; },
      get evmSubDir() { return w.evmSubDir; },
      get pendingSolSubs() { return w.pendingSolSubs; },
      get pendingEvmSubs() { return w.pendingEvmSubs; },
      set subTimer(v) { w.subTimer = v; },
      get subTimer() { return w.subTimer; },
      isSolComplete: () => true,
      clearAckTimer: () => {
        clearTimeout(w.subAckTimer);
        w.subAckTimer = null;
      },
      onSubError: () => {
        w.status = 'error';
        emitStateIfChanged();
        try { socket.terminate(); } catch {}
      }
    };

    socket.on('open', () => {
      if (w.ws !== socket || !running) return;
      w.attempt = 0;
      w.lastRotatedAt = now();
      w.consecutiveOutOnly = 0;
      w.consecutiveInOnly = 0;
      w.status = 'connected';
      emitStateIfChanged();

      const ctrl = dispatchChainSubscriptions(info, w, socket, primaryState);
      primaryState.isSolComplete = ctrl.isSolComplete;

      if (subAckTimeoutMs > 0) {
        clearTimeout(w.subAckTimer);
        w.subAckTimer = setTimeout(() => {
          w.subAckTimer = null;
          if (w.ws !== socket || !running) return;
          const missing = info.type === 'evm'
            ? w.pendingEvmSubs.size > 0
            : (w.subToWallet.size === 0 && (w.pendingSolSubs.size > 0 || !primaryState.isSolComplete()));
          if (missing) {
            w.status = 'error';
            emitStateIfChanged();
            try { socket.terminate(); } catch {}
          }
        }, subAckTimeoutMs);
      }

      if (rotateIntervalMs > 0) {
        clearInterval(w.rotateTimer);
        w.rotateTimer = setInterval(() => {
          rotateChainWatcher(chain);
        }, rotateIntervalMs);
      }

      if (info.type === 'evm') {
        attachHeartbeat(w, socket, 9999, 'eth_blockNumber', []);
      } else {
        attachHeartbeat(w, socket, 99999, 'getHealth');
      }
    });

    socket.on('message', rawData => {
      if (w.ws !== socket || !running) return;
      clearTimeout(w.pongTimer);
      w.pongTimer = null;
      processChainSocketMessage(
        chain,
        w,
        info,
        primaryState,
        rawData,
        () => w.ws === socket,
        null
      );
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
      clearTimeout(w.subAckTimer);
      clearInterval(w.pingTimer);
      clearInterval(w.rotateTimer);
      w.subTimer = null;
      w.pongTimer = null;
      w.subAckTimer = null;
      w.pingTimer = null;
      w.rotateTimer = null;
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
    const evmWallets = [];
    const solWallets = [];
    for (const wallet of getEnabledWallets()) {
      if (wallet.chain === 'sol') solWallets.push(wallet);
      else evmWallets.push(wallet);
    }
    if (evmWallets.length) {
      for (const evmChain of getActiveEvmChains()) {
        grouped.set(evmChain, evmWallets);
      }
    }
    if (solWallets.length) {
      grouped.set('sol', solWallets);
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
        rotatingWs: null,
        status: 'disconnected',
        addrsSig,
        wallets,
        walletMap,
        reconnectTimer: null,
        subTimer: null,
        pongTimer: null,
        subAckTimer: null,
        rotatingAckTimer: null,
        overlapTimer: null,
        pingTimer: null,
        rotateTimer: null,
        lastRotatedAt: 0,
        consecutiveOutOnly: 0,
        consecutiveInOnly: 0,
        attempt: 0,
        subToWallet: new Map(),
        evmSubDir: new Map(),
        pendingSolSubs: new Map(),
        pendingEvmSubs: new Map()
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

  const SAMPLE_EVM_TOKENS = {
    bsc: { address: '0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82', symbol: 'CAKE', name: 'PancakeSwap', priceText: '$2.31', marketCapText: '$680M', quoteAmountText: '6.2' },
    eth: { address: '0x6982508145454ce325ddbe47a25d4ec3d2311933', symbol: 'PEPE', name: 'Pepe', priceText: '$0.000018', marketCapText: '$7.5B', quoteAmountText: '1.8' },
    base: { address: '0x532f27101965dd16442e59d40670faf5ebb142e4', symbol: 'BRETT', name: 'Brett', priceText: '$0.14', marketCapText: '$1.4B', quoteAmountText: '1.2' },
    hyperevm: { address: '0x5555555555555555555555555555555555555555', symbol: 'PURR', name: 'Purr', priceText: '$0.38', marketCapText: '$220M', quoteAmountText: '45' },
    robinhood: { address: '0x0bd7d308f8e1639fab988df18a8011f41eacad73', symbol: 'HOODMEME', name: 'Robinhood Meme', priceText: '$0.042', marketCapText: '$18M', quoteAmountText: '0.8' },
    elysium: { address: '0xba876237b0f021a6c6d852d6c26e107997cc5e81', symbol: 'MONTRA', name: 'Montra', priceText: '$0.095', marketCapText: '$24M', quoteAmountText: '30' },
    xlayer: { address: '0xe538905cf8410324e03a5a23c1c177a474d59b2b', symbol: 'OKDOG', name: 'X Layer Meme', priceText: '$0.015', marketCapText: '$12M', quoteAmountText: '25' },
    arbitrum: { address: '0x912ce59144191c1204e64559fe8253a0e49e6548', symbol: 'ARB', name: 'Arbitrum', priceText: '$0.92', marketCapText: '$3.8B', quoteAmountText: '1.5' }
  };

  function emitSampleEvent(side = 'buy') {
    const cleanSide = side === 'sell' ? 'sell' : 'buy';
    const wallets = smartMoneyCore.sanitizeWallets(getSettings?.()?.smartMoneyWallets);
    const chosen = wallets[0] || {
      id: 'demo-wallet',
      chain: 'evm',
      address: '0x000000000000000000000000000000000000dead',
      label: '榜一聪明钱',
      color: '#e11d48'
    };
    const isSol = chosen.chain === 'sol';
    const evmChains = getActiveEvmChains();
    const chain = isSol ? 'sol' : evmChains[sampleChainIdx++ % evmChains.length];
    const sampleMeta = isSol
      ? {
          address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
          symbol: 'JUP',
          name: 'Jupiter',
          priceText: '$0.842',
          marketCapText: '$1.14B',
          tokenAmountText: '12.5K',
          quoteAmountText: '18.5'
        }
      : {
          tokenAmountText: '8.42K',
          ...(SAMPLE_EVM_TOKENS[chain] || SAMPLE_EVM_TOKENS.bsc)
        };
    const evt = {
      id: `demo-${cleanSide}-${now()}-${Math.random().toString(36).slice(2, 7)}`,
      demo: true,
      chain,
      chainName: smartMoneyCore.CHAINS[chain]?.name || chain.toUpperCase(),
      side: cleanSide,
      walletId: chosen.id,
      walletAddress: chosen.address,
      walletLabel: chosen.label,
      walletColor: chosen.color,
      walletSound: chosen.sound || '',
      tokenAddress: sampleMeta.address,
      tokenSymbol: sampleMeta.symbol,
      tokenName: sampleMeta.name,
      tokenAmountText: sampleMeta.tokenAmountText,
      quoteSymbol: isSol ? 'SOL' : (smartMoneyCore.CHAINS[chain]?.nativeSymbol || 'ETH'),
      quoteAmountText: sampleMeta.quoteAmountText,
      priceText: sampleMeta.priceText,
      marketCapText: sampleMeta.marketCapText,
      txHash: 'demo-tx',
      gmgnUrl: smartMoneyCore.gmgnTokenUrl(chain, sampleMeta.address),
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
