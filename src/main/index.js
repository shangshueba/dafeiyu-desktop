/* Main entry point for 大肥鱼 (Dafeiyu Desktop Pet). */
const fs = require('fs');
const path = require('path');
const {
  app,
  protocol,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  powerMonitor,
  clipboard,
  safeStorage,
  screen
} = require('electron');

const core = require('../shared/core');
const i18n = require('../shared/i18n');
const caCore = require('../shared/ca-core');
const updatesCore = require('../shared/updates');
const BinanceConnection = require('../shared/binance-connection');
const GmgnConnection = require('../shared/gmgn-connection');
const { createJsonFileStore, createVaultStore } = require('./store');
const { createNewsService } = require('./news-service');
const { createPriceService } = require('./price-service');
const { createCaService } = require('./ca-service');
const { createSmartMoneyService } = require('./smart-money-service');
const { createSkinService } = require('./skin-service');
const { createPetWindowManager } = require('./pet-window');
const { createHomeWindowManager } = require('./home-window');
const { createTrayPopoverManager } = require('./tray-popover');
const { registerIpc } = require('./ipc');

const SMOKE_MODE = process.env.DAFEIYU_SMOKE === '1';

if (SMOKE_MODE) {
  app.commandLine.appendSwitch('use-mock-keychain');
}

if (process.env.DAFEIYU_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.DAFEIYU_USER_DATA));
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'dafeiyu-skin',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
]);

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
  process.exit(0);
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.dafeiyu.desktop');
}

function appendRuntimeErrorLog(label, err) {
  try {
    const logPath = path.join(app.getPath('userData'), 'runtime-error.log');
    try {
      const st = fs.statSync(logPath);
      if (st.size > 262144) fs.truncateSync(logPath, 0);
    } catch {}
    const msg = err?.stack || err?.message || String(err || '');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${label}: ${msg}\n`, 'utf8');
  } catch {}
}

process.on('uncaughtException', err => {
  appendRuntimeErrorLog('uncaughtException', err);
});

process.on('unhandledRejection', reason => {
  appendRuntimeErrorLog('unhandledRejection', reason);
});

let isQuitting = false;
let tray = null;

function createApplicationMenu(openHome, lang = 'zh') {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  const t = (key, vars) => i18n.t(lang, key, vars);
  const template = [
    {
      label: t('app.name'),
      submenu: [
        { label: t('menu.openHome'), click: () => openHome() },
        { type: 'separator' },
        { role: 'hide', label: t('menu.hideWindow') },
        { role: 'quit', label: t('menu.quit') }
      ]
    },
    {
      label: t('menu.edit'),
      submenu: [
        { role: 'undo', label: t('menu.undo') },
        { role: 'redo', label: t('menu.redo') },
        { type: 'separator' },
        { role: 'cut', label: t('menu.cut') },
        { role: 'copy', label: t('menu.copy') },
        { role: 'paste', label: t('menu.paste') },
        { role: 'selectAll', label: t('menu.selectAll') }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function syncLoginItem(enabled) {
  if (SMOKE_MODE || !app.isPackaged) return;
  if (process.platform !== 'darwin' && process.platform !== 'win32') return;
  try {
    const loginArgs = process.platform === 'win32' ? ['--opened-at-login'] : undefined;
    const current = app.getLoginItemSettings(loginArgs ? { args: loginArgs } : undefined);
    const want = Boolean(enabled);
    if (Boolean(current.openAtLogin) !== want) {
      app.setLoginItemSettings({
        openAtLogin: want,
        ...(loginArgs ? { args: loginArgs } : {})
      });
    }
  } catch {}
}

function buildTrayIcon() {
  if (process.platform === 'darwin') {
    const img = nativeImage.createFromPath(path.join(__dirname, '../../assets/icons/trayTemplate.png'));
    img.setTemplateImage(true);
    return img;
  }
  return nativeImage.createFromPath(path.join(__dirname, '../../assets/icons/app-icon-win.ico'));
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  const settingsStore = createJsonFileStore(
    path.join(userDataDir, 'settings.json'),
    core.DEFAULTS,
    core.sanitizeSettings
  );
  const newsHistoryStore = createJsonFileStore(
    path.join(userDataDir, 'news-history.json'),
    { items: [] }
  );
  const smartMoneyHistoryStore = createJsonFileStore(
    path.join(userDataDir, 'smart-money-history.json'),
    { events: [], seenKeys: [] }
  );
  const vaultDir = path.join(userDataDir, 'vault');
  const binanceVault = createVaultStore('binance', {
    vaultDir,
    safeStorage,
    allowPlaintextFallback: SMOKE_MODE
  });
  const gmgnVault = createVaultStore('gmgn', {
    vaultDir,
    safeStorage,
    allowPlaintextFallback: SMOKE_MODE
  });
  const updateStore = createJsonFileStore(path.join(userDataDir, 'update-cache.json'), {});
  const updateMemory = {
    async get(key) { return updateStore.read()[key]; },
    async set(key, value) { const cur = updateStore.read(); cur[key] = value; updateStore.write(cur); }
  };

  let settings = settingsStore.read();
  syncLoginItem(Boolean(settings.launchAtLogin));
  const getSettings = () => settings;
  const updateSettings = patch => {
    settings = core.patchSettings(settings, patch);
    settingsStore.write(settings);
    if ('launchAtLogin' in patch) {
      syncLoginItem(Boolean(settings.launchAtLogin));
    }
    return settings;
  };

  const skinService = createSkinService({
    builtinDir: path.join(__dirname, '../../assets/skins'),
    userSkinsDir: path.join(userDataDir, 'skins')
  });
  skinService.scan();

  protocol.handle('dafeiyu-skin', async request => {
    const resolved = skinService.resolveAssetRequest(request.url);
    if (!resolved) {
      return new Response('Not Found', { status: 404 });
    }
    const bytes = await fs.promises.readFile(resolved.filePath);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': resolved.mimeType,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'private, max-age=3600'
      }
    });
  });

  const binance = BinanceConnection.create({ store: binanceVault });
  const gmgn = GmgnConnection.create({ store: gmgnVault });
  const updatesService = updatesCore.create({
    currentVersion: app.getVersion(),
    store: updateMemory
  });
  const caService = createCaService({
    readClipboardText: () => clipboard.readText()
  });

  const petManager = createPetWindowManager({
    getSettings,
    onPositionCommitted: pos => updateSettings({ position: pos }),
    smokeMode: SMOKE_MODE
  });
  const homeManager = createHomeWindowManager({
    isQuitting: () => isQuitting,
    onShow: () => homeManager.send('state:changed', ipcController?.buildStatePayload?.()),
    smokeMode: SMOKE_MODE
  });
  const popoverManager = createTrayPopoverManager({
    onShow: () => popoverManager.send('state:changed', ipcController?.buildStatePayload?.()),
    smokeMode: SMOKE_MODE
  });

  const newsService = createNewsService({
    historyStore: newsHistoryStore,
    getSettings,
    offlineMode: SMOKE_MODE
  });

  const priceService = createPriceService({
    getSettings,
    onRulesChanged: rules => {
      updateSettings({ priceAlertRules: rules });
      ipcController.broadcastState();
    },
    offlineMode: SMOKE_MODE
  });
  const smartMoneyService = createSmartMoneyService({
    historyStore: smartMoneyHistoryStore,
    getSettings,
    offlineMode: SMOKE_MODE
  });

  let ipcController;
  let fallbackTrayMenu = null;
  let lastMenuLang = '';
  let autoClipTimer = null;
  let idleCheckTimer = null;
  let systemPowerPaused = false;
  let idlePowerPaused = false;
  let lastObservedClip = '';
  let autoClipInFlight = false;
  const recentAutoAddr = new Map();

  function syncPowerPauseState() {
    petManager.setPowerPaused(systemPowerPaused || idlePowerPaused);
  }

  function markOwnClipboardWrite(text) {
    lastObservedClip = String(text || '');
  }

  function stopAutoClipboardWatcher() {
    if (autoClipTimer) {
      clearInterval(autoClipTimer);
      autoClipTimer = null;
    }
  }

  async function pollClipboardForCa() {
    if (autoClipInFlight || SMOKE_MODE || systemPowerPaused) return;
    const s = getSettings();
    if (!s.caAutoClipboard || !s.enabled || s.collapsed) return;
    let raw = '';
    try {
      raw = String(clipboard.readText() || '');
    } catch {
      return;
    }
    if (!raw || raw === lastObservedClip) return;
    lastObservedClip = raw;

    const candidate = caCore.extractAutoClipboardCa(raw);
    if (!candidate) return;
    const key = candidate.address.toLowerCase();
    const now = Date.now();
    if (now - (recentAutoAddr.get(key) || 0) < 30000) return;

    autoClipInFlight = true;
    try {
      const snapshot = await caService.lookupAutoClipboardText(raw);
      if (snapshot) {
        recentAutoAddr.set(key, Date.now());
        if (recentAutoAddr.size > 40) {
          const oldestKey = recentAutoAddr.keys().next().value;
          if (oldestKey) recentAutoAddr.delete(oldestKey);
        }
        petManager.send('ca:result', { snapshot, auto: true });
        homeManager.send('state:changed', ipcController.buildStatePayload());
      }
    } finally {
      autoClipInFlight = false;
    }
  }

  function syncAutoClipboardWatcher() {
    const s = getSettings();
    const shouldWatch = Boolean(s.caAutoClipboard && s.enabled && !s.collapsed && !SMOKE_MODE);
    if (!shouldWatch) {
      stopAutoClipboardWatcher();
      return;
    }
    if (!autoClipTimer) {
      try {
        lastObservedClip = String(clipboard.readText() || '');
      } catch {
        lastObservedClip = '';
      }
      autoClipTimer = setInterval(pollClipboardForCa, 850);
    }
  }

  function refreshTrayAndShortcuts() {
    const s = getSettings();
    const lang = i18n.normalizeLang(s.language);
    const t = (key, vars) => i18n.t(lang, key, vars);

    if (lang !== lastMenuLang) {
      lastMenuLang = lang;
      createApplicationMenu(tab => homeManager.open(tab), lang);
      homeManager.setTitle(t('app.windowTitle'));
      if (tray && !tray.isDestroyed()) {
        tray.setToolTip(t('app.trayTooltip'));
      }
    }

    if (tray && !tray.isDestroyed()) {
      fallbackTrayMenu = Menu.buildFromTemplate([
        { label: t('menu.openHome'), click: () => homeManager.open('room') },
        { label: t('menu.resetPos'), click: () => ipcController.applySettingsPatch({ position: { displayId: '', relX: 0.92, relY: 0.88 }, enabled: true, collapsed: false }) },
        { type: 'separator' },
        {
          label: t('menu.quit'),
          click: () => {
            isQuitting = true;
            app.quit();
          }
        }
      ]);
    }

    globalShortcut.unregisterAll();
    if (!SMOKE_MODE && s.shortcutsEnabled) {
      const bind = (accel, fn) => {
        if (!accel) return;
        try { globalShortcut.register(accel, fn); } catch {}
      };
      bind(s.shortcutCaLookup, () => triggerClipboardCa());
      bind(s.shortcutBinance, () => petManager.send('pet:command', { type: 'query-binance' }));
      bind(s.shortcutGmgn, () => petManager.send('pet:command', { type: 'query-gmgn' }));
      bind(s.shortcutTogglePet, () => {
        const cur = getSettings();
        ipcController.applySettingsPatch({ enabled: !cur.enabled });
      });
    }

    syncAutoClipboardWatcher();
  }

  async function triggerClipboardCa() {
    try {
      const snapshot = await caService.lookupClipboard();
      petManager.send('ca:result', { snapshot });
      homeManager.send('state:changed', ipcController.buildStatePayload());
    } catch (error) {
      petManager.send('ca:result', { error: error.message });
    }
  }

  ipcController = registerIpc({
    appVersion: app.getVersion(),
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
    encryptionStatus: () => binanceVault.encryptionStatus(),
    syncTrayAndShortcuts: refreshTrayAndShortcuts,
    onPopoverCommand: async command => {
      if (command === 'binance') petManager.send('pet:command', { type: 'query-binance' });
      else if (command === 'gmgn') petManager.send('pet:command', { type: 'query-gmgn' });
      else if (command === 'ca') await triggerClipboardCa();
    },
    onClipboardWrite: markOwnClipboardWrite,
    onQuitApp: () => {
      isQuitting = true;
      app.quit();
    },
    smokeMode: SMOKE_MODE
  });

  newsService.on('push', entry => {
    const s = getSettings();
    if (entry?.forceReplay || !s.newsDnd) {
      if (idlePowerPaused && !systemPowerPaused) {
        idlePowerPaused = false;
        syncPowerPauseState();
      }
      petManager.send('news:push', entry);
    }
  });

  newsService.on('read-all', () => {
    petManager.send('news:cleared');
  });

  newsService.on('read', id => {
    petManager.send('news:read', { id });
  });
  newsService.on('update', state => homeManager.send('news:update', state));
  newsService.on('status', status => {
    homeManager.send('news:status', status);
    popoverManager.send('news:status', status);
  });

  priceService.on('alert', alert => {
    if (idlePowerPaused && !systemPowerPaused) {
      idlePowerPaused = false;
      syncPowerPauseState();
    }
    petManager.send('price:alert', alert);
  });
  priceService.on('state', state => {
    homeManager.send('price:state', state);
    popoverManager.send('price:state', state);
  });

  smartMoneyService.on('event', evt => {
    const s = getSettings();
    if (evt?.demo || !s.smartMoneyDnd) {
      if (idlePowerPaused && !systemPowerPaused) {
        idlePowerPaused = false;
        syncPowerPauseState();
      }
      petManager.send('smart-money:event', evt);
    }
  });
  smartMoneyService.on('state', state => homeManager.send('smart-money:state', state));

  createApplicationMenu(tab => homeManager.open(tab), settings.language);

  if (!SMOKE_MODE) {
    tray = new Tray(buildTrayIcon());
    tray.setToolTip(i18n.t(settings.language, 'app.trayTooltip'));
    tray.on('click', (_event, bounds) => {
      popoverManager.toggle(bounds || tray.getBounds());
    });
    tray.on('right-click', () => {
      popoverManager.hide();
      if (fallbackTrayMenu) tray.popUpContextMenu(fallbackTrayMenu);
    });
    tray.on('double-click', () => {
      popoverManager.hide();
      homeManager.open('room');
    });
  }

  petManager.create();
  const openedAtLogin = !SMOKE_MODE && (
    process.platform === 'darwin'
      ? (() => {
          try { return Boolean(app.getLoginItemSettings().wasOpenedAtLogin); } catch { return false; }
        })()
      : process.platform === 'win32'
        ? process.argv.includes('--opened-at-login')
        : false
  );
  if (SMOKE_MODE || !openedAtLogin || !settings.enabled) {
    homeManager.open('room');
  }

  refreshTrayAndShortcuts();
  newsService.start();
  priceService.start();
  smartMoneyService.start();

  if (!SMOKE_MODE) {
    idleCheckTimer = setInterval(() => {
      if (isQuitting || systemPowerPaused) return;
      try {
        const idleSec = powerMonitor.getSystemIdleTime();
        if (!idlePowerPaused && idleSec >= 600) {
          idlePowerPaused = true;
          syncPowerPauseState();
        } else if (idlePowerPaused && idleSec < 30) {
          idlePowerPaused = false;
          syncPowerPauseState();
        }
      } catch {}
    }, 30000);
  }

  app.on('before-quit', () => {
    stopAutoClipboardWatcher();
    if (idleCheckTimer) {
      clearInterval(idleCheckTimer);
      idleCheckTimer = null;
    }
    if (resumeRecreateTimer) {
      clearTimeout(resumeRecreateTimer);
      resumeRecreateTimer = null;
    }
    newsService.stop();
    priceService.stop();
    smartMoneyService.stop();
  });

  let resumeRecreateTimer = null;
  function schedulePetRecovery(delayMs = 1200) {
    if (isQuitting || SMOKE_MODE || !getSettings().enabled) return;
    clearTimeout(resumeRecreateTimer);
    resumeRecreateTimer = setTimeout(() => {
      resumeRecreateTimer = null;
      if (!isQuitting && getSettings().enabled) {
        petManager.recreate();
      }
    }, delayMs);
  }

  app.on('child-process-gone', (_event, details) => {
    if (details?.type) {
      appendRuntimeErrorLog('child-process-gone', `${details.type}: ${details.reason || ''} (${details.exitCode ?? ''})`);
    }
    if (!isQuitting && !SMOKE_MODE && details?.type === 'GPU') {
      schedulePetRecovery(500);
    }
  });

  powerMonitor.on('suspend', () => {
    systemPowerPaused = true;
    syncPowerPauseState();
  });

  powerMonitor.on('lock-screen', () => {
    systemPowerPaused = true;
    syncPowerPauseState();
  });

  powerMonitor.on('resume', () => {
    systemPowerPaused = false;
    idlePowerPaused = false;
    syncPowerPauseState();
    newsService.reconnect();
    priceService.reconnect();
    smartMoneyService.reconnect();
    if (!SMOKE_MODE && getSettings().enabled) {
      petManager.ensureAlive();
      petManager.reclamp();
    }
  });

  powerMonitor.on('unlock-screen', () => {
    systemPowerPaused = false;
    idlePowerPaused = false;
    syncPowerPauseState();
    const smStatus = smartMoneyService.getStatus();
    if (smStatus.enabled && smStatus.watchedCount > 0 && smStatus.wsStatus !== 'connected') {
      smartMoneyService.reconnect();
    }
    if (!SMOKE_MODE && getSettings().enabled) {
      petManager.ensureAlive();
      petManager.reclamp();
    }
  });

  app.on('second-instance', () => {
    homeManager.open('room');
  });

  app.on('activate', () => {
    homeManager.open('room');
  });

  if (SMOKE_MODE) {
    console.log('DAFEIYU_SMOKE_READY');
    if (process.env.DAFEIYU_SMOKE_RUN === '1') {
      runSmokeDriver({ petManager, homeManager, popoverManager, newsService, priceService, caService, ipcController }).catch(err => {
        console.error('DAFEIYU_SMOKE_FAIL', err);
        process.exitCode = 1;
        app.exit(1);
      });
    }
  }
});

async function runSmokeDriver({ petManager, homeManager, popoverManager, newsService, priceService, ipcController }) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const outDir = process.env.DAFEIYU_SMOKE_SHOTS || '';
  const errors = [];

  const petWin = petManager.getWindow();
  const homeWin = homeManager.getWindow();
  const popoverWin = popoverManager.ensureWindow();
  for (const [name, w] of [['pet', petWin], ['home', homeWin], ['popover', popoverWin]]) {
    w.webContents.on('console-message', (e, legacyLevel, legacyMsg) => {
      const level = typeof legacyLevel === 'number' ? legacyLevel : e?.level;
      const msg = typeof legacyMsg === 'string' ? legacyMsg : (e?.message || '');
      if (level === 'error' || (typeof level === 'number' && level >= 3)) {
        errors.push(`${name} console error: ${msg}`);
      }
    });
    w.webContents.on('render-process-gone', (_e, details) => {
      errors.push(`${name} crashed: ${details?.reason}`);
    });
  }

  const waitLoaded = w => new Promise(resolve => {
    if (!w.webContents.isLoading()) resolve();
    else w.webContents.once('did-finish-load', resolve);
  });
  await Promise.all([waitLoaded(petWin), waitLoaded(homeWin), waitLoaded(popoverWin)]);
  await sleep(700);

  // Verify pet Canvas/layered-rig readiness
  const petStatus = await petWin.webContents.executeJavaScript(`(async () => {
    await window.__DAFEIYU_PET_DEBUG__.ready();
    return window.__DAFEIYU_PET_DEBUG__.state;
  })()`);
  if (!petStatus?.rig || petStatus.rig.frame < 1) {
    throw new Error('Pet rig failed to render frame: ' + JSON.stringify(petStatus));
  }
  if (petStatus.rig.renderer !== 'layered-rig' || petStatus.rig.rigParts < 3) {
    throw new Error('Expected layered-rig renderer on builtin dafeiyu, got: ' + JSON.stringify(petStatus.rig));
  }

  // Test high-dynamic run ('alert'), jump ('profit'), and directional drag physics
  await petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.renderSample('alert', 0.12)`);
  await sleep(60);
  const runState = await petWin.webContents.executeJavaScript('window.__DAFEIYU_PET_DEBUG__.state');
  if (runState.rig.renderer !== 'layered-rig' || runState.rig.rigParts !== 7) {
    throw new Error('Pet alert layered-rig state invalid: ' + JSON.stringify(runState));
  }
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'pet-run.png'), (await petWin.webContents.capturePage()).toPNG());
  }

  await petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.renderSample('profit', 0.50)`);
  await sleep(60);
  const jumpState = await petWin.webContents.executeJavaScript('window.__DAFEIYU_PET_DEBUG__.state');
  if (jumpState.rig.renderer !== 'layered-rig' || jumpState.rig.rigParts !== 7 || !jumpState.rig.confetti) {
    throw new Error('Pet profit layered-rig state invalid: ' + JSON.stringify(jumpState));
  }
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'pet-jump.png'), (await petWin.webContents.capturePage()).toPNG());
  }

  await petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.renderSample('drag', 0.25, 0.72)`);
  await sleep(60);
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'pet-drag-right.png'), (await petWin.webContents.capturePage()).toPNG());
  }
  await petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.renderSample('drag', 0.35, -0.72)`);
  await sleep(60);
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'pet-drag-left.png'), (await petWin.webContents.capturePage()).toPNG());
  }

  // Build deterministic 6-phase real canvas QA strips across all 12 actions
  if (outDir) {
    const sheets = await petWin.webContents.executeJavaScript(`(() => {
      const dbg = window.__DAFEIYU_PET_DEBUG__;
      const canvas = document.getElementById('pet-canvas');
      const groups = [
        [
          ['alert', [0.00, 0.08, 0.16, 0.25, 0.33, 0.42].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['profit', [0.08, 0.22, 0.36, 0.50, 0.66, 0.88].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['drag', [{t:0.05,s:-0.72},{t:0.15,s:-0.45},{t:0.25,s:0},{t:0.35,s:0.45},{t:0.45,s:0.72},{t:0.55,s:0.2}].map(x => ({ t:x.t, s:x.s, lbl:'sw='+x.s }))],
          ['buy', [0.00, 0.14, 0.28, 0.42, 0.56, 0.70].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['pout', [0.00, 0.12, 0.18, 0.32, 0.42, 0.62].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['pat', [0.00, 0.08, 0.22, 0.40, 0.75, 1.20].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))]
        ],
        [
          ['idle', [0.10, 1.00, 2.50, 4.34, 4.37, 4.41].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['sleep', [0.00, 0.45, 0.90, 1.35, 1.80, 2.25].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['close', [0.00, 0.45, 0.90, 1.30, 1.75, 2.20].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['comfort', [0.00, 0.45, 0.95, 1.40, 1.90, 2.40].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['news', [0.10, 0.90, 1.70, 3.44, 3.47, 3.51].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))],
          ['peek', [0.30, 0.65, 1.05, 1.50, 1.95, 2.45].map(t => ({ t, s: 0, lbl: t.toFixed(2)+'s' }))]
        ]
      ];
      return groups.map(rows => {
        const thumb = 190, labelW = 110;
        const out = document.createElement('canvas');
        out.width = labelW + 6 * thumb;
        out.height = rows.length * thumb;
        const ctx = out.getContext('2d');
        ctx.fillStyle = '#24344e';
        ctx.fillRect(0, 0, out.width, out.height);
        rows.forEach(([act, steps], rIdx) => {
          const y0 = rIdx * thumb;
          ctx.fillStyle = '#ffffff';
          ctx.font = '600 15px -apple-system, sans-serif';
          ctx.fillText(act, 16, y0 + 95);
          steps.forEach((st, cIdx) => {
            const x0 = labelW + cIdx * thumb;
            ctx.fillStyle = (rIdx + cIdx) % 2 === 0 ? '#324869' : '#f1f5fb';
            ctx.fillRect(x0, y0, thumb, thumb);
            dbg.renderSample(act, st.t, st.s);
            const sx = canvas.width * 0.22;
            const sy = canvas.height * 0.30;
            const sw = canvas.width * 0.56;
            const sh = canvas.height * 0.54;
            ctx.drawImage(canvas, sx, sy, sw, sh, x0 + 4, y0 + 12, thumb - 8, thumb - 16);
            ctx.fillStyle = (rIdx + cIdx) % 2 === 0 ? '#dbe8ff' : '#1e355c';
            ctx.font = '12px monospace';
            ctx.fillText(st.lbl, x0 + 8, y0 + 16);
          });
        });
        return out.toDataURL('image/png');
      });
    })()`);
    sheets.forEach((dataUrl, i) => {
      const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
      fs.writeFileSync(path.join(outDir, `rig-motion-qa-${i + 1}.png`), Buffer.from(b64, 'base64'));
    });
  }
  await petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.play('idle', { silent: true })`);

  // Trigger demo news & CA bubbles on pet window for verification + screenshots
  newsService.emitSamplePush();
  await sleep(600);
  await petWin.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const petNewsState = await petWin.webContents.executeJavaScript('window.__DAFEIYU_PET_DEBUG__.state');
  if (petNewsState.bubbleHidden || petNewsState.activeBubbleMode !== 'news' || petNewsState.action !== 'news') {
    throw new Error('Pet news bubble/pose state invalid: ' + JSON.stringify(petNewsState));
  }
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'pet-news.png'), (await petWin.webContents.capturePage()).toPNG());
  }

  await petWin.webContents.executeJavaScript("window.__DAFEIYU_PET_DEBUG__.play('idle', { silent: true })");
  petWin.webContents.send('ca:result', {
    auto: true,
    snapshot: {
      address: 'So11111111111111111111111111111111111111112',
      symbol: 'SOL',
      name: 'Wrapped SOL',
      chainId: 'solana',
      chainLabel: 'Solana',
      dexId: 'orca',
      priceText: '$142.80',
      change24h: { value: 6.42, text: '+6.42%' },
      marketCapText: '$68.40B',
      liquidityText: '$18.09M',
      volume24hText: '$57.77M',
      gmgnUrl: 'https://gmgn.ai/sol/token/So11111111111111111111111111111111111111112',
      dexScreenerUrl: 'https://dexscreener.com/solana/So11111111111111111111111111111111111111112'
    }
  });
  await sleep(400);
  await petWin.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const petCaState = await petWin.webContents.executeJavaScript('window.__DAFEIYU_PET_DEBUG__.state');
  if (petCaState.bubbleHidden || petCaState.activeBubbleMode !== 'ca' || petCaState.action !== 'news') {
    throw new Error('Pet CA bubble/pose state invalid: ' + JSON.stringify(petCaState));
  }
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'pet-ca.png'), (await petWin.webContents.capturePage()).toPNG());
  }

  // Verify GMGN & Binance finance popups render as rectangular rich bubbles with provider icons (no green dot)
  for (const prov of ['gmgn', 'binance']) {
    await petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.showDemoFinanceBubble(${JSON.stringify(prov)})`);
    await sleep(220);
    const finCheck = await petWin.webContents.executeJavaScript(`(() => {
      const b = document.getElementById('pet-bubble');
      const outline = document.querySelector('.bubble-outline');
      const icon = document.querySelector('#bubble-head img.provider-icon');
      return {
        hidden: Boolean(b?.hidden),
        rich: Boolean(b?.classList.contains('rich-bubble')),
        finance: Boolean(b?.classList.contains('finance-bubble')),
        outlineDisplay: outline ? getComputedStyle(outline).display : '',
        rows: document.querySelectorAll('#bubble-body .finance-row').length,
        hasLiveDot: Boolean(document.querySelector('#bubble-head .live-dot')),
        hasProviderIcon: Boolean(icon),
        iconLoaded: Boolean(icon && icon.complete && icon.naturalWidth > 0),
        iconSrcMatch: Boolean(icon && icon.src.includes('provider-' + ${JSON.stringify(prov)} + '.png'))
      };
    })()`);
    if (
      finCheck.hidden ||
      !finCheck.rich ||
      !finCheck.finance ||
      finCheck.outlineDisplay !== 'none' ||
      finCheck.rows !== 2 ||
      finCheck.hasLiveDot ||
      !finCheck.hasProviderIcon ||
      !finCheck.iconLoaded ||
      !finCheck.iconSrcMatch
    ) {
      throw new Error(`Finance rich-bubble check failed for ${prov}: ` + JSON.stringify(finCheck));
    }
    if (outDir) {
      fs.writeFileSync(path.join(outDir, `pet-finance-${prov}.png`), (await petWin.webContents.capturePage()).toPNG());
    }
  }

  // Verify far-right & far-left screen-edge bubble clamping and angled thought dots
  const primaryDisplay = screen.getPrimaryDisplay();
  const dBounds = primaryDisplay.bounds;
  ipcController.applySettingsPatch({ position: { displayId: String(primaryDisplay.id), relX: 1, relY: 0.88 } });
  newsService.emitSamplePush();
  await sleep(320);
  await petWin.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const rightWinBounds = petWin.getBounds();
  const rightLayout = await petWin.webContents.executeJavaScript('window.__DAFEIYU_PET_DEBUG__.layout');
  if (
    (dBounds.width >= petManager.PET_WIN_WIDTH && (rightWinBounds.x < dBounds.x || rightWinBounds.x + rightWinBounds.width > dBounds.x + dBounds.width)) ||
    !rightLayout?.bubbleRect ||
    rightLayout.bubbleRect.left < 8 ||
    rightLayout.bubbleRect.right > 432 ||
    !(rightLayout.smallDotCx > rightLayout.bigDotCx)
  ) {
    throw new Error('Right-edge bubble placement failed: ' + JSON.stringify({ dBounds, rightWinBounds, rightLayout }));
  }
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'pet-edge-right.png'), (await petWin.webContents.capturePage()).toPNG());
  }

  ipcController.applySettingsPatch({ position: { displayId: String(primaryDisplay.id), relX: 0, relY: 0.88 } });
  await sleep(320);
  await petWin.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const leftWinBounds = petWin.getBounds();
  const leftLayout = await petWin.webContents.executeJavaScript('window.__DAFEIYU_PET_DEBUG__.layout');
  if (
    (dBounds.width >= petManager.PET_WIN_WIDTH && (leftWinBounds.x < dBounds.x || leftWinBounds.x + leftWinBounds.width > dBounds.x + dBounds.width)) ||
    !leftLayout?.bubbleRect ||
    leftLayout.bubbleRect.left < 8 ||
    leftLayout.bubbleRect.right > 432 ||
    !(leftLayout.smallDotCx < leftLayout.bigDotCx)
  ) {
    throw new Error('Left-edge bubble placement failed: ' + JSON.stringify({ dBounds, leftWinBounds, leftLayout }));
  }
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'pet-edge-left.png'), (await petWin.webContents.capturePage()).toPNG());
  }

  ipcController.applySettingsPatch({ position: { displayId: String(primaryDisplay.id), relX: 0.92, relY: 0.88 } });
  await petWin.webContents.executeJavaScript(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await sleep(120);

  // Verify all 6 tabs in Home window & capture screenshots
  await homeWin.webContents.executeJavaScript('window.__DAFEIYU_HOME_DEBUG__.roomReady()');
  priceService.handleTickerUpdate('BTCUSDT', '96420.50', '93200.00');
  priceService.handleTickerUpdate('SOLUSDT', '142.80', '134.10');
  await sleep(250);

  for (const tab of ['room', 'news', 'alerts', 'smartmoney', 'finance', 'skins', 'settings']) {
    await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.activateTab(${JSON.stringify(tab)})`);
    if (tab === 'skins') {
      await homeWin.webContents.executeJavaScript('Promise.all([window.__DAFEIYU_HOME_DEBUG__.skinsReady(), window.__DAFEIYU_HOME_DEBUG__.galleryReady()])');
      await sleep(420);
    } else {
      await sleep(360);
    }
    const active = await homeWin.webContents.executeJavaScript('window.__DAFEIYU_HOME_DEBUG__.currentTab');
    if (active !== tab) throw new Error('Tab switch failed for ' + tab);
    if (outDir) {
      fs.writeFileSync(path.join(outDir, `home-${tab}.png`), (await homeWin.webContents.capturePage()).toPNG());
    }
  }

  // Verify white-circle / black-X button, hover ? tooltips, sidebar/topbar drag regions & pinned topbar scroll
  const uiChecks = await homeWin.webContents.executeJavaScript(`(() => {
    const xBtn = document.getElementById('author-x-link');
    const xRect = xBtn?.getBoundingClientRect();
    const xStyle = xBtn ? getComputedStyle(xBtn) : null;
    const xBg = (xStyle?.backgroundColor.match(/\\d+/g) || []).map(Number);
    const xInk = (xStyle?.color.match(/\\d+/g) || []).map(Number);
    const sidebar = document.querySelector('.sidebar');
    const topbar = document.querySelector('.topbar');
    const scroller = document.getElementById('main-scroll');
    const tips = document.querySelectorAll('.help-tip');
    if (tips[0]) tips[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const tipEl = document.getElementById('glass-tooltip');
    const tipVisible = Boolean(tipEl && !tipEl.hidden && tipEl.textContent.trim().length > 0);
    if (tips[0]) tips[0].dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));

    const prevTab = document.querySelector('.nav-item.active')?.dataset.tab || 'room';
    document.querySelector('.nav-item[data-tab="settings"]')?.click();
    if (scroller) scroller.scrollTo({ top: 200, behavior: 'instant' });
    const scrolled = scroller ? scroller.scrollTop : 0;
    const topbarTopAfterScroll = topbar ? topbar.getBoundingClientRect().top : -1;
    if (scroller) scroller.scrollTo({ top: 0, behavior: 'instant' });
    if (prevTab !== 'settings') document.querySelector('.nav-item[data-tab="' + prevTab + '"]')?.click();

    const mainEl = document.getElementById('main-content');
    const bodyBg = (getComputedStyle(document.body).backgroundColor.match(/\\d+/g) || []).map(Number);
    const mainBg = (mainEl ? getComputedStyle(mainEl).backgroundColor.match(/\\d+/g) || [] : []).map(Number);
    const isNeutralWhite = rgb => rgb.length >= 3 && rgb[0] >= 245 && rgb[1] >= 245 && rgb[2] >= 245 && Math.abs(rgb[0] - rgb[2]) <= 6;

    const skinCards = [...document.querySelectorAll('#skins-grid .skin-card')];
    const skinCardNames = skinCards.map(c => c.querySelector('.skin-name')?.textContent.trim() || '');
    const allSkinCardsClean = skinCards.length >= 7 && skinCards.every(card => {
      const frame = card.querySelector('.skin-avatar-wrap .sprite-frame');
      const title = card.querySelector('.skin-name')?.textContent.trim() || '';
      return Boolean(
        card.querySelectorAll('p, .skin-swatch-row').length === 0 &&
        frame &&
        frame.dataset.poseIndex === '0' &&
        frame.style.backgroundImage.includes('dafeiyu-skin://') &&
        title.length > 0
      );
    });
    const expectedOrder = ['大肥鱼', '奶蛙', 'CZ', '一姐', '老马', '皮衣黄', '懂王'];
    const skinOrderMatches = expectedOrder.every((name, idx) => skinCardNames[idx] === name);

    const updBtn = document.getElementById('check-updates');
    const updRect = updBtn?.getBoundingClientRect();
    const navColor = (getComputedStyle(document.querySelector('.nav-item:not(.active)')).color.match(/\\d+/g) || []).map(Number);

    return {
      xEmptyText: xBtn ? xBtn.textContent.trim() === '' : false,
      xCircle: Boolean(xRect && xRect.width >= 24 && Math.abs(xRect.width - xRect.height) < 2),
      xWhiteBg: xBg.length >= 3 && xBg[0] >= 240 && xBg[1] >= 240 && xBg[2] >= 240,
      xDarkInk: xInk.length >= 3 && xInk[0] <= 40 && xInk[1] <= 40 && xInk[2] <= 40,
      xNoDrag: xStyle?.webkitAppRegion === 'no-drag',
      noSidebarVaultTip: !document.getElementById('sidebar-vault-tip'),
      noTopbarVersionPill: !document.querySelector('.topbar .version-pill'),
      footerVersionOk: Boolean(document.querySelector('footer #app-version')?.textContent.trim()),
      updEmptyText: updBtn ? updBtn.textContent.trim() === '' : false,
      updCircle: Boolean(updRect && updRect.width >= 24 && Math.abs(updRect.width - updRect.height) < 2),
      defaultObsidianTheme: document.documentElement.dataset.theme === 'obsidian',
      navDarkInk: navColor.length >= 3 && navColor[0] <= 45 && navColor[1] <= 45 && navColor[2] <= 45,
      autoClipboardToggleExists: Boolean(document.getElementById('opt-ca-auto-clipboard')),
      sidebarDrag: Boolean(sidebar && getComputedStyle(sidebar).webkitAppRegion === 'drag'),
      topbarDrag: Boolean(topbar && getComputedStyle(topbar).webkitAppRegion === 'drag'),
      scrolled,
      topbarPinned: Math.abs(topbarTopAfterScroll) < 1,
      tipCount: tips.length,
      tipVisible,
      whiteBodyBg: isNeutralWhite(bodyBg),
      whiteMainBg: isNeutralWhite(mainBg),
      skinsNoBadge: !document.querySelector('.nav-item[data-tab="skins"] em'),
      newsBadgeExists: Boolean(document.getElementById('nav-news-badge')),
      navOrderOk: JSON.stringify([...document.querySelectorAll('#sidebar-nav .nav-item')].map(el => el.dataset.tab)) === '["room","skins","news","alerts","smartmoney","finance","settings"]',
      skinCardCount: skinCards.length,
      skinOrderMatches,
      allSkinCardsClean,
      skinCardNames
    };
  })()`);
  if (
    !uiChecks.xEmptyText ||
    !uiChecks.xCircle ||
    !uiChecks.xWhiteBg ||
    !uiChecks.xDarkInk ||
    !uiChecks.xNoDrag ||
    !uiChecks.noSidebarVaultTip ||
    !uiChecks.noTopbarVersionPill ||
    !uiChecks.footerVersionOk ||
    !uiChecks.updEmptyText ||
    !uiChecks.updCircle ||
    !uiChecks.defaultObsidianTheme ||
    !uiChecks.navDarkInk ||
    !uiChecks.autoClipboardToggleExists ||
    !uiChecks.sidebarDrag ||
    !uiChecks.topbarDrag ||
    !(uiChecks.scrolled > 0) ||
    !uiChecks.topbarPinned ||
    uiChecks.tipCount < 10 ||
    !uiChecks.tipVisible ||
    !uiChecks.whiteBodyBg ||
    !uiChecks.whiteMainBg ||
    !uiChecks.skinsNoBadge ||
    !uiChecks.newsBadgeExists ||
    !uiChecks.navOrderOk ||
    uiChecks.skinCardCount < 7 ||
    !uiChecks.skinOrderMatches ||
    !uiChecks.allSkinCardsClean
  ) {
    throw new Error('Home UI icon/tooltip/skin checks failed: ' + JSON.stringify(uiChecks));
  }

  // Wait for lens tracking to settle on active nav tab, then verify magnification & zero overflow
  await sleep(480);
  const navMagnifyChecks = await homeWin.webContents.executeJavaScript(`(() => {
    const parseScaleX = tr => {
      if (!tr || tr === 'none') return 1;
      const m = tr.match(/matrix\\(([-0-9.e]+),/);
      return m ? Number(m[1]) : 1;
    };
    const activeNav = document.querySelector('#sidebar-nav .nav-item.active');
    const idleNav = document.querySelector('#sidebar-nav .nav-item:not(.active)');
    const activeSpan = activeNav?.querySelector(':scope > span');
    const idleSpan = idleNav?.querySelector(':scope > span');
    const allNoOverflow = [...document.querySelectorAll('#sidebar-nav .nav-item')].every(item => {
      const sp = item.querySelector(':scope > span');
      if (!sp) return true;
      return sp.getBoundingClientRect().right <= item.getBoundingClientRect().right + 1;
    });
    return {
      activeTab: activeNav?.dataset.tab || '',
      activeLensMag: activeNav ? Number(getComputedStyle(activeNav).getPropertyValue('--lens-mag').trim() || 0) : 0,
      activeScaleX: activeSpan ? parseScaleX(getComputedStyle(activeSpan).transform) : 0,
      idleScaleX: idleSpan ? parseScaleX(getComputedStyle(idleSpan).transform) : 0,
      allNoOverflow
    };
  })()`);
  if (
    navMagnifyChecks.activeLensMag !== 1 ||
    !(navMagnifyChecks.activeScaleX >= 1.12) ||
    !(navMagnifyChecks.idleScaleX <= 1.01) ||
    !navMagnifyChecks.allNoOverflow
  ) {
    throw new Error('Home sidebar lens magnification checks failed: ' + JSON.stringify(navMagnifyChecks));
  }

  // Verify uniform visual height between dafeiyu and standard-atlas skin ('cz') at identical size=180
  const measurePetCharHeight = async () => petWin.webContents.executeJavaScript(`(() => {
    const dbg = window.__DAFEIYU_PET_DEBUG__;
    const { dataUrl } = dbg.renderSample('idle', 0, 0);
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
        let minY = height, maxY = -1;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] > 20) {
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        resolve(maxY >= minY ? maxY - minY + 1 : 0);
      };
      img.src = dataUrl;
    });
  })()`);
  const dafeiyuHeight = await measurePetCharHeight();

  // Verify switching to built-in standard-atlas skins ('naiwa' & 'cz') and back to 'dafeiyu'
  await homeWin.webContents.executeJavaScript(`document.querySelectorAll('#skins-grid .skin-card')[1]?.click()`);
  await sleep(320);
  await Promise.all([
    homeWin.webContents.executeJavaScript(`Promise.all([window.__DAFEIYU_HOME_DEBUG__.roomReady(), window.__DAFEIYU_HOME_DEBUG__.galleryReady()])`),
    petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.ready()`)
  ]);
  const naiwaSwitchCheck = await homeWin.webContents.executeJavaScript(`(() => ({
    roomSkin: document.getElementById('room-active-skin')?.textContent.trim() || '',
    galleryBg: document.querySelector('#action-gallery .sprite-frame')?.style.backgroundImage || '',
    galleryRectMode: document.querySelector('#action-gallery .sprite-frame')?.dataset.poseIndex || ''
  }))()`);
  if (naiwaSwitchCheck.roomSkin !== '奶蛙' || !naiwaSwitchCheck.galleryBg.includes('/naiwa/')) {
    throw new Error('Switch to Naiwa skin failed: ' + JSON.stringify(naiwaSwitchCheck));
  }
  const naiwaHeight = await measurePetCharHeight();
  const naiwaScaleDiff = Math.abs(naiwaHeight - dafeiyuHeight) / Math.max(1, dafeiyuHeight);
  if (naiwaScaleDiff > 0.12) {
    throw new Error(`Uniform skin scale check failed: dafeiyu=${dafeiyuHeight}, naiwa=${naiwaHeight}, diff=${naiwaScaleDiff.toFixed(3)}`);
  }

  await homeWin.webContents.executeJavaScript(`document.querySelectorAll('#skins-grid .skin-card')[2]?.click()`);
  await sleep(320);
  await Promise.all([
    homeWin.webContents.executeJavaScript(`Promise.all([window.__DAFEIYU_HOME_DEBUG__.roomReady(), window.__DAFEIYU_HOME_DEBUG__.galleryReady()])`),
    petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.ready()`)
  ]);
  const czSwitchCheck = await homeWin.webContents.executeJavaScript(`(() => ({
    roomSkin: document.getElementById('room-active-skin')?.textContent.trim() || '',
    galleryBg: document.querySelector('#action-gallery .sprite-frame')?.style.backgroundImage || '',
    galleryRectMode: document.querySelector('#action-gallery .sprite-frame')?.dataset.poseIndex || ''
  }))()`);
  if (czSwitchCheck.roomSkin !== 'CZ' || !czSwitchCheck.galleryBg.includes('/cz/')) {
    throw new Error('Switch to CZ skin failed: ' + JSON.stringify(czSwitchCheck));
  }
  const czHeight = await measurePetCharHeight();
  const scaleDiff = Math.abs(czHeight - dafeiyuHeight) / Math.max(1, dafeiyuHeight);
  if (scaleDiff > 0.12) {
    throw new Error(`Uniform skin scale check failed: dafeiyu=${dafeiyuHeight}, cz=${czHeight}, diff=${scaleDiff.toFixed(3)}`);
  }
  if (outDir) {
    await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.activateTab('room')`);
    await sleep(320);
    fs.writeFileSync(path.join(outDir, 'home-room-cz.png'), (await homeWin.webContents.capturePage()).toPNG());
    await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.activateTab('skins')`);
    await sleep(220);
  }
  await homeWin.webContents.executeJavaScript(`document.querySelectorAll('#skins-grid .skin-card')[0]?.click()`);
  await sleep(320);
  await homeWin.webContents.executeJavaScript(`Promise.all([window.__DAFEIYU_HOME_DEBUG__.roomReady(), window.__DAFEIYU_HOME_DEBUG__.galleryReady()])`);

  // Verify UI theme switching in Settings (obsidian -> emerald -> obsidian)
  await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.activateTab('settings')`);
  await sleep(220);
  await homeWin.webContents.executeJavaScript(`document.querySelector('.theme-swatch-btn[data-theme-id="emerald"]')?.click()`);
  await sleep(180);
  const emeraldTheme = await homeWin.webContents.executeJavaScript(`document.documentElement.dataset.theme`);
  if (emeraldTheme !== 'emerald') {
    throw new Error('Theme switch to emerald failed: ' + emeraldTheme);
  }
  await homeWin.webContents.executeJavaScript(`document.querySelector('.theme-swatch-btn[data-theme-id="obsidian"]')?.click()`);
  await sleep(180);

  await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.setLanguage('en')`);
  await sleep(280);
  const enSettingsTitle = await homeWin.webContents.executeJavaScript(`document.getElementById('breadcrumb').textContent`);
  if (enSettingsTitle !== 'Preferences') {
    throw new Error('Expected English breadcrumb Preferences, got: ' + enSettingsTitle);
  }
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'home-settings-en.png'), (await homeWin.webContents.capturePage()).toPNG());
  }
  await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.activateTab('room')`);
  await sleep(320);
  const enRoomTitle = await homeWin.webContents.executeJavaScript(`document.getElementById('breadcrumb').textContent`);
  if (enRoomTitle !== 'Pet Room') {
    throw new Error('Expected English breadcrumb Pet Room, got: ' + enRoomTitle);
  }
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'home-room-en.png'), (await homeWin.webContents.capturePage()).toPNG());
  }
  await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.setLanguage('zh')`);
  await sleep(160);

  // Verify Equation News sidebar unread badge increments and clears properly
  newsService.ingestItems([{
    no: 999888,
    time: new Date().toISOString(),
    channels: ['main'],
    source: 'QA',
    zh: '未读角标验证快讯',
    en: 'Unread badge QA news',
    url: 'https://eqn.news/'
  }], { silent: false });
  await sleep(140);
  const badgeUnread = await homeWin.webContents.executeJavaScript(`(() => {
    const b = document.getElementById('nav-news-badge');
    return { hidden: Boolean(b?.hidden), text: b?.textContent.trim() || '' };
  })()`);
  if (badgeUnread.hidden || badgeUnread.text !== '1') {
    throw new Error('News unread badge check failed: ' + JSON.stringify(badgeUnread));
  }

  // Verify Equation News inbox "再次弹窗" appears right before "标为已读" and triggers pet news popup
  await homeWin.webContents.executeJavaScript(`window.__DAFEIYU_HOME_DEBUG__.activateTab('news')`);
  await sleep(200);
  const newsButtonsCheck = await homeWin.webContents.executeJavaScript(`(() => {
    const foot = document.querySelector('#news-list .news-item .news-item-foot');
    if (!foot) return null;
    const btns = [...foot.querySelectorAll('button')];
    const replayIdx = btns.findIndex(b => b.classList.contains('news-replay-btn'));
    const readIdx = btns.findIndex(b => b.classList.contains('news-mark-read-btn'));
    return { replayIdx, readIdx };
  })()`);
  if (!newsButtonsCheck || newsButtonsCheck.replayIdx < 0 || newsButtonsCheck.readIdx !== newsButtonsCheck.replayIdx + 1) {
    throw new Error('News replay button order check failed: ' + JSON.stringify(newsButtonsCheck));
  }
  await petWin.webContents.executeJavaScript(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await sleep(100);
  await homeWin.webContents.executeJavaScript(`document.querySelector('#news-list .news-replay-btn')?.click()`);
  await sleep(280);
  const replayedState = await petWin.webContents.executeJavaScript(`window.__DAFEIYU_PET_DEBUG__.state`);
  if (replayedState.bubbleHidden || replayedState.activeBubbleMode !== 'news') {
    throw new Error('News replay popup failed: ' + JSON.stringify(replayedState));
  }

  newsService.markAllRead();
  await sleep(140);
  const badgeCleared = await homeWin.webContents.executeJavaScript(`Boolean(document.getElementById('nav-news-badge')?.hidden)`);
  if (!badgeCleared) {
    throw new Error('News unread badge did not hide after markAllRead');
  }

  popoverManager.show({ x: 800, y: 24, width: 22, height: 22 });
  await sleep(450);
  if (outDir) {
    fs.writeFileSync(path.join(outDir, 'tray-popover.png'), (await popoverWin.webContents.capturePage()).toPNG());
  }
  popoverManager.hide();

  if (errors.length) {
    throw new Error('Renderer errors detected: ' + errors.join('; '));
  }

  console.log('DAFEIYU_SMOKE_PASS', JSON.stringify({ petStatus, runState, jumpState, petNewsState }));
  isQuitting = true;
  app.quit();
}

app.on('before-quit', () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // Keep background pet & tray alive until explicit quit.
  if (SMOKE_MODE) {
    app.quit();
  }
});
