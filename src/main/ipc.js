/* Main-process IPC router with strict allowlist and credential isolation. */
const { ipcMain, dialog, shell, clipboard, screen } = require('electron');
const core = require('../shared/core');
const alertsCore = require('../shared/alerts-core');
const smartMoneyCore = require('../shared/smart-money-core');
const { detectActiveContext } = require('./context-detector');
const { isAllowedExternalUrl } = require('./home-window');

function registerIpc({
  appVersion,
  getSettings,
  updateSettings,
  petManager,
  homeManager,
  popoverManager,
  binance,
  gmgn,
  newsService,
  priceService,
  caService,
  smartMoneyService,
  skinService,
  updatesService,
  encryptionStatus,
  syncTrayAndShortcuts,
  onPopoverCommand,
  onClipboardWrite,
  onQuitApp,
  smokeMode = false
}) {
  function broadcastState() {
    const payload = buildStatePayload();
    petManager.send('state:changed', payload);
    homeManager.send('state:changed', payload);
    popoverManager?.send?.('state:changed', payload);
    return payload;
  }

  function buildStatePayload() {
    const settings = getSettings();
    return {
      settings,
      skins: skinService.list(),
      activeSkin: skinService.get(settings.skinId),
      news: newsService.getState(),
      price: priceService.getState(),
      smartMoney: smartMoneyService?.getState?.() || { status: {}, events: [] },
      caHistory: caService.getHistory(),
      petLayout: petManager.getLayout?.() || { petY: null },
      appInfo: {
        version: appVersion,
        platform: process.platform,
        arch: process.arch,
        encryptionStatus: encryptionStatus(),
        smokeMode
      }
    };
  }

  function applySettingsPatch(patch, { fromDrag = false } = {}) {
    const next = updateSettings(patch);
    petManager.applySettings(next);
    if (!fromDrag) {
      newsService.refreshConfig();
      priceService.refreshConfig();
      smartMoneyService?.refreshConfig?.();
      syncTrayAndShortcuts?.();
    }
    broadcastState();
    return { ok: true, ...buildStatePayload() };
  }

  ipcMain.handle('state:get', () => buildStatePayload());

  ipcMain.handle('settings:patch', (_event, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('无效的设置变更');
    }
    return applySettingsPatch(patch);
  });

  ipcMain.on('pet:set-interactive', (_event, interactive) => {
    petManager.setInteractive(Boolean(interactive));
  });

  ipcMain.on('pet:set-hit-rects', (_event, rects) => {
    petManager.setHitRects?.(rects);
  });

  ipcMain.on('pet:drag-start', () => {
    petManager.beginDrag();
  });

  ipcMain.on('pet:drag-move', (_event, payload) => {
    if (payload?.relative) {
      if (!Number.isFinite(payload.dx) || !Number.isFinite(payload.dy)) return;
      petManager.moveBy(payload.dx, payload.dy);
      return;
    }
    petManager.dragToCursor();
  });

  ipcMain.handle('pet:drag-end', () => {
    const pos = petManager.commitPosition();
    if (!pos) return { ok: false };
    return applySettingsPatch({ position: pos }, { fromDrag: true });
  });

  ipcMain.handle('pet:reset-position', (_event, preset) => {
    const primary = screen.getPrimaryDisplay();
    const pos = preset === 'left'
      ? { displayId: String(primary.id), relX: 0.04, relY: 0.88 }
      : { displayId: String(primary.id), relX: 0.92, relY: 0.88 };
    petManager.ensureAlive?.();
    return applySettingsPatch({ position: pos, collapsed: false, enabled: true });
  });

  ipcMain.handle('pet:click-probe', async () => {
    const settings = getSettings();
    const context = settings.clickMode === 'auto'
      ? await detectActiveContext()
      : { kind: 'other', source: 'override', chain: '' };
    const action = core.clickActionForContext(settings, context);
    return { action, context, settings };
  });

  ipcMain.handle('pet:demo-action', (_event, payload) => {
    const event = core.demoEvent(payload?.action, payload?.chain);
    petManager.send('pet:command', { type: 'demo-action', event });
    return { ok: true, event };
  });

  ipcMain.handle('home:open', (_event, tab) => {
    homeManager.open(typeof tab === 'string' ? tab : '');
    return { ok: true };
  });

  ipcMain.handle('context:test', async () => {
    const context = await detectActiveContext();
    const settings = getSettings();
    return {
      context,
      routedAction: core.clickActionForContext(settings, context)
    };
  });

  ipcMain.handle('app:open-external', async (_event, url) => {
    if (!isAllowedExternalUrl(url)) {
      throw new Error('仅允许在默认浏览器中打开安全的 HTTPS 链接');
    }
    await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('clipboard:write', (_event, text) => {
    const written = String(text || '').slice(0, 1024);
    onClipboardWrite?.(written);
    clipboard.writeText(written);
    return { ok: true };
  });

  ipcMain.handle('updates:check', async () => {
    return updatesService.check();
  });

  // Binance IPC
  ipcMain.handle('finance:binance:status', async () => ({ connection: await binance.status() }));
  ipcMain.handle('finance:binance:save', async (_event, payload) => {
    const connection = await binance.save(payload?.apiKey, payload?.secret);
    return { connection };
  });
  ipcMain.handle('finance:binance:clear', async () => ({ connection: await binance.clear() }));
  ipcMain.handle('finance:binance:finance', async (_event, mode) => {
    const s = getSettings();
    const finance = await binance.finance(mode || s.binanceView);
    return { finance };
  });
  ipcMain.handle('finance:binance:start', async (_event, mode) => {
    const s = getSettings();
    const finance = await binance.start(mode || s.binanceView);
    return { finance };
  });
  ipcMain.handle('finance:binance:peek', async (_event, mode) => {
    const s = getSettings();
    const finance = await binance.peek(mode || s.binanceView);
    return { finance };
  });

  // GMGN IPC
  ipcMain.handle('finance:gmgn:status', async () => ({ connection: await gmgn.status() }));
  ipcMain.handle('finance:gmgn:report', async () => ({ report: await gmgn.report() }));
  ipcMain.handle('finance:gmgn:save', async (_event, payload) => {
    const connection = await gmgn.save(payload?.apiKey, payload?.addresses, payload?.defaultChain);
    return { connection };
  });
  ipcMain.handle('finance:gmgn:clear', async () => ({ connection: await gmgn.clear() }));
  ipcMain.handle('finance:gmgn:test', async () => gmgn.test());
  ipcMain.handle('finance:gmgn:start', async (_event, chain) => ({ finance: await gmgn.start(chain) }));
  ipcMain.handle('finance:gmgn:peek', async (_event, chain) => ({ finance: await gmgn.peek(chain) }));

  // Equation News IPC
  ipcMain.handle('news:sync', async () => newsService.syncNow({ silent: true }));
  ipcMain.handle('news:mark-read', (_event, id) => newsService.markRead(id));
  ipcMain.handle('news:mark-all-read', () => newsService.markAllRead());
  ipcMain.handle('news:replay', (_event, id) => {
    const entry = newsService.replayItem(id);
    if (!entry) throw new Error('未找到该条快讯');
    return { ok: true, entry };
  });
  ipcMain.handle('news:demo-push', () => {
    const entry = newsService.emitSamplePush();
    return { ok: true, entry };
  });

  // Price Sentinel IPC
  ipcMain.handle('price:add-rule', (_event, rawRule) => {
    const rule = alertsCore.sanitizeRule(rawRule);
    if (!rule) throw new Error('行情规则参数无效，请检查交易对与目标数值');
    const s = getSettings();
    const rules = [rule, ...(s.priceAlertRules || [])];
    const watch = alertsCore.sanitizeWatchSymbols([...(s.priceWatchSymbols || []), rule.symbol]);
    return applySettingsPatch({ priceAlertRules: rules, priceWatchSymbols: watch });
  });

  ipcMain.handle('price:toggle-rule', (_event, id) => {
    const s = getSettings();
    const rules = (s.priceAlertRules || []).map(r => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    return applySettingsPatch({ priceAlertRules: rules });
  });

  ipcMain.handle('price:delete-rule', (_event, id) => {
    const s = getSettings();
    const rules = (s.priceAlertRules || []).filter(r => r.id !== id);
    return applySettingsPatch({ priceAlertRules: rules });
  });

  ipcMain.handle('price:set-symbols', (_event, rawSymbols) => {
    const list = typeof rawSymbols === 'string'
      ? rawSymbols.split(/[\s,，;；]+/).filter(Boolean)
      : Array.isArray(rawSymbols)
        ? rawSymbols
        : [];
    const sanitized = alertsCore.sanitizeWatchSymbols(list);
    return applySettingsPatch({ priceWatchSymbols: sanitized });
  });

  ipcMain.handle('price:demo-alert', (_event, direction) => {
    const sample = priceService.triggerSampleAlert(direction);
    return { ok: true, alert: sample };
  });

  // Smart Money IPC
  ipcMain.handle('smart-money:add-wallet', (_event, rawWallet) => {
    const wallet = smartMoneyCore.sanitizeWallet(rawWallet);
    if (!wallet) {
      throw new Error('地址或公链格式无效，请检查 EVM (0x...) / Solana 地址');
    }
    const s = getSettings();
    const current = s.smartMoneyWallets || [];
    if (current.some(w => w.chain === wallet.chain && w.address === wallet.address)) {
      throw new Error('该链上的此钱包地址已在监控名单中');
    }
    if (current.length >= smartMoneyCore.MAX_WALLETS) {
      throw new Error(`最多支持监控 ${smartMoneyCore.MAX_WALLETS} 个聪明钱地址`);
    }
    return applySettingsPatch({ smartMoneyWallets: [wallet, ...current] });
  });

  ipcMain.handle('smart-money:import-wallets', (_event, payload) => {
    const text = String(payload?.text || '');
    if (!text.trim()) throw new Error('请粘贴 GMGN 导出的 JSON 或地址列表');
    const parsed = smartMoneyCore.parseWalletImport(text, {
      defaultEvmChains: payload?.defaultEvmChains,
      defaultSound: payload?.defaultSound,
      colorMode: payload?.colorMode === 'fixed' ? 'fixed' : 'auto',
      color: payload?.color
    });
    if (!parsed.wallets.length) {
      throw new Error('未识别到有效的 EVM (0x...) 或 Solana 钱包地址');
    }
    const s = getSettings();
    const current = smartMoneyCore.sanitizeWallets(s.smartMoneyWallets);
    const existingKeys = new Set(current.map(w => `${w.chain}:${w.address}`));
    const toAdd = [];
    let skippedDuplicate = parsed.skippedDuplicate;
    let truncated = 0;
    for (const w of parsed.wallets) {
      const key = `${w.chain}:${w.address}`;
      if (existingKeys.has(key)) {
        skippedDuplicate++;
        continue;
      }
      if (current.length + toAdd.length >= smartMoneyCore.MAX_WALLETS) {
        truncated++;
        continue;
      }
      existingKeys.add(key);
      toAdd.push(w);
    }
    const nextState = toAdd.length
      ? applySettingsPatch({ smartMoneyWallets: [...toAdd, ...current] })
      : buildStatePayload();
    return {
      ...nextState,
      summary: {
        added: toAdd.length,
        skippedDuplicate,
        skippedInvalid: parsed.skippedInvalid,
        truncated,
        total: current.length + toAdd.length
      }
    };
  });

  ipcMain.handle('smart-money:update-wallet', (_event, payload) => {
    const id = String(payload?.id || '').trim();
    if (!id) throw new Error('未找到目标钱包');
    const s = getSettings();
    let found = false;
    const next = (s.smartMoneyWallets || []).map(w => {
      if (w.id !== id) return w;
      found = true;
      return smartMoneyCore.sanitizeWallet({
        ...w,
        ...(payload.label !== undefined ? { label: payload.label } : {}),
        ...(payload.color !== undefined ? { color: payload.color } : {}),
        ...(payload.enabled !== undefined ? { enabled: payload.enabled } : {}),
        ...(payload.sound !== undefined ? { sound: payload.sound } : {})
      }) || w;
    });
    if (!found) throw new Error('未找到目标钱包');
    return applySettingsPatch({ smartMoneyWallets: next });
  });

  ipcMain.handle('smart-money:delete-wallet', (_event, id) => {
    const s = getSettings();
    const next = (s.smartMoneyWallets || []).filter(w => w.id !== id);
    return applySettingsPatch({ smartMoneyWallets: next });
  });

  ipcMain.handle('smart-money:clear-events', () => {
    const smartMoney = smartMoneyService?.clearEvents?.() || { status: {}, events: [] };
    return { ok: true, smartMoney };
  });

  ipcMain.handle('smart-money:demo-event', (_event, side) => {
    const event = smartMoneyService?.emitSampleEvent?.(side);
    return { ok: true, event };
  });

  ipcMain.handle('smart-money:reconnect', () => {
    smartMoneyService?.reconnect?.();
    return { ok: true, smartMoney: smartMoneyService?.getState?.() || { status: {}, events: [] } };
  });

  // CA Lookup IPC
  ipcMain.handle('ca:lookup', async (_event, input) => {
    const snapshot = await caService.lookupInput(input);
    homeManager.send('state:changed', buildStatePayload());
    return { snapshot, history: caService.getHistory() };
  });

  ipcMain.handle('ca:lookup-clipboard', async () => {
    const snapshot = await caService.lookupClipboard();
    petManager.send('ca:result', { snapshot });
    homeManager.send('state:changed', buildStatePayload());
    return { snapshot, history: caService.getHistory() };
  });

  // Skins IPC
  ipcMain.handle('skins:set-active', (_event, skinId) => {
    const skin = skinService.get(skinId);
    if (!skin) throw new Error('未找到指定皮肤');
    petManager.ensureAlive?.();
    return applySettingsPatch({ skinId: skin.id });
  });

  ipcMain.handle('skins:import-dialog', async () => {
    const hostWin = homeManager.getWindow();
    const result = await dialog.showOpenDialog(hostWin || undefined, {
      title: '选择皮肤文件夹（须包含 skin.json 与图集 PNG）',
      properties: ['openDirectory']
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const imported = skinService.importFolder(result.filePaths[0]);
    const state = applySettingsPatch({ skinId: imported.id });
    return { canceled: false, imported, ...state };
  });

  ipcMain.handle('popover:command', async (_event, command) => {
    await onPopoverCommand?.(command);
    return { ok: true };
  });

  ipcMain.handle('popover:hide', () => {
    popoverManager?.hide?.();
    return { ok: true };
  });

  ipcMain.handle('app:quit', () => {
    onQuitApp?.();
    return { ok: true };
  });

  return { broadcastState, buildStatePayload, applySettingsPatch };
}

module.exports = {
  registerIpc
};
