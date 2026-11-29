/* Transparent, non-activating, click-through desktop pet overlay window. */
const path = require('path');
const { BrowserWindow, screen } = require('electron');
const core = require('../shared/core');
const petBounds = require('../shared/pet-bounds');

const { PET_WIN_WIDTH, PET_WIN_HEIGHT } = petBounds;
const IS_WIN32 = process.platform === 'win32';

function createPetWindowManager({ getSettings, onPositionCommitted, smokeMode = false } = {}) {
  let win = null;
  let interactive = false;
  let powerPaused = false;
  let screenListenersBound = false;
  let currentPetX = petBounds.defaultPetX(core.DEFAULTS.size);
  let currentPetY = petBounds.defaultPetY(core.DEFAULTS.size);
  let currentCenter = { x: 0, y: 0 };
  let dragGrabOffset = null;
  let hitRects = [];
  let winHitTimer = null;
  let recreateTimer = null;

  function applyIgnoreMouse(ignore) {
    if (!win || win.isDestroyed()) return;
    if (IS_WIN32) {
      win.setIgnoreMouseEvents(Boolean(ignore));
    } else {
      win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    }
  }

  function stopWinHitTestLoop() {
    if (winHitTimer) {
      clearTimeout(winHitTimer);
      winHitTimer = null;
    }
  }

  function clearRecreateTimer() {
    if (recreateTimer) {
      clearTimeout(recreateTimer);
      recreateTimer = null;
    }
  }

  function computeFallbackRect() {
    const size = core.clamp(Number(getSettings()?.size) || core.DEFAULTS.size, 100, 280);
    return {
      left: currentPetX - 6,
      top: currentPetY - 6,
      right: currentPetX + size + 6,
      bottom: currentPetY + size + 6
    };
  }

  function pollWinHitTest() {
    if (!IS_WIN32 || !win || win.isDestroyed() || !win.isVisible()) return 200;
    if (dragGrabOffset) {
      if (!interactive) {
        interactive = true;
        applyIgnoreMouse(false);
      }
      return 60;
    }
    try {
      const cursor = screen.getCursorScreenPoint();
      const wb = win.getBounds();
      const inside = petBounds.isCursorInHitRects(cursor, wb, hitRects, computeFallbackRect());
      if (inside !== interactive) {
        interactive = inside;
        applyIgnoreMouse(!inside);
      }
      const nearPad = 120;
      const nearWindow =
        cursor.x >= wb.x - nearPad &&
        cursor.x <= wb.x + wb.width + nearPad &&
        cursor.y >= wb.y - nearPad &&
        cursor.y <= wb.y + wb.height + nearPad;
      return inside || nearWindow ? 60 : 200;
    } catch {
      return 200;
    }
  }

  function scheduleWinHitTestTick(delayMs = 60) {
    if (!IS_WIN32 || smokeMode || powerPaused) return;
    stopWinHitTestLoop();
    winHitTimer = setTimeout(() => {
      winHitTimer = null;
      if (!IS_WIN32 || smokeMode || powerPaused || !win || win.isDestroyed()) return;
      const nextDelay = pollWinHitTest();
      scheduleWinHitTestTick(nextDelay);
    }, delayMs);
  }

  function startWinHitTestLoop() {
    if (!IS_WIN32 || smokeMode || powerPaused) return;
    const nextDelay = pollWinHitTest();
    scheduleWinHitTestTick(nextDelay);
  }

  function setPowerPaused(paused) {
    const next = Boolean(paused);
    if (powerPaused === next) return;
    powerPaused = next;
    if (next) {
      stopWinHitTestLoop();
    } else {
      startWinHitTestLoop();
    }
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('pet:power-state', { paused: next });
    }
  }

  function applyWindowPolicies(settings) {
    if (!win || win.isDestroyed()) return;
    if (process.platform === 'darwin') {
      win.setAlwaysOnTop(Boolean(settings.alwaysOnTop), 'floating');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: !settings.hideOnFullscreen });
    } else {
      const winLevel = settings.hideOnFullscreen ? 'floating' : 'screen-saver';
      win.setAlwaysOnTop(Boolean(settings.alwaysOnTop), winLevel);
    }
    if (settings.enabled) {
      if (!win.isVisible()) win.showInactive();
    } else if (win.isVisible()) {
      win.hide();
    }
  }

  function emitLayout(force = false) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    if (force || currentPetX !== null || currentPetY !== null) {
      win.webContents.send('pet:layout', { petX: currentPetX, petY: currentPetY });
    }
  }

  function applyPlacement(placement, size, { forceEmit = false } = {}) {
    if (!win || win.isDestroyed()) return;
    const safeSize = core.clamp(Number(size) || core.DEFAULTS.size, 100, 280);
    const defY = petBounds.defaultPetY(safeSize);
    const beforeBounds = win.getBounds();
    if (beforeBounds.width === PET_WIN_WIDTH && beforeBounds.height === PET_WIN_HEIGHT) {
      win.setPosition(placement.winX, placement.winY);
    } else {
      win.setBounds({
        x: placement.winX,
        y: placement.winY,
        width: PET_WIN_WIDTH,
        height: PET_WIN_HEIGHT
      });
    }
    let actual = win.getBounds();
    if (actual.width !== PET_WIN_WIDTH || actual.height !== PET_WIN_HEIGHT) {
      win.setBounds({
        x: placement.winX,
        y: placement.winY,
        width: PET_WIN_WIDTH,
        height: PET_WIN_HEIGHT
      });
      actual = win.getBounds();
    }
    const desiredLeft = Math.round(placement.centerX - safeSize / 2);
    const desiredTop = Math.round(placement.centerY - safeSize / 2);
    const actualPetX = Math.round(
      core.clamp(desiredLeft - actual.x, -Math.round(safeSize * 0.75), PET_WIN_WIDTH - Math.round(safeSize * 0.25))
    );
    const minPetY = IS_WIN32 ? 0 : -Math.round(safeSize * 0.75);
    const actualPetY = Math.round(core.clamp(desiredTop - actual.y, minPetY, defY));
    currentCenter = {
      x: actual.x + actualPetX + safeSize / 2,
      y: actual.y + actualPetY + safeSize / 2
    };
    const changed = actualPetX !== currentPetX || actualPetY !== currentPetY;
    currentPetX = actualPetX;
    currentPetY = actualPetY;
    if (changed || forceEmit) {
      emitLayout(true);
    }
  }

  function reclamp() {
    if (!win || win.isDestroyed() || dragGrabOffset) return;
    const settings = getSettings();
    const placement = petBounds.computePlacementFromPosition(
      settings.position,
      settings.size,
      screen.getAllDisplays(),
      screen.getPrimaryDisplay()
    );
    applyPlacement(placement, settings.size);
  }

  function scheduleRecreate(delayMs = 400) {
    if (smokeMode) return;
    clearRecreateTimer();
    recreateTimer = setTimeout(() => {
      recreateTimer = null;
      recreate();
    }, delayMs);
  }

  function recreate() {
    clearRecreateTimer();
    stopWinHitTestLoop();
    dragGrabOffset = null;
    hitRects = [];
    interactive = false;
    if (win && !win.isDestroyed()) {
      const old = win;
      win = null;
      try { old.destroy(); } catch {}
    } else {
      win = null;
    }
    return create();
  }

  function ensureAlive() {
    if (!win || win.isDestroyed()) {
      return create();
    }
    return win;
  }

  function create() {
    if (win && !win.isDestroyed()) return win;
    const settings = getSettings();
    const placement = petBounds.computePlacementFromPosition(
      settings.position,
      settings.size,
      screen.getAllDisplays(),
      screen.getPrimaryDisplay()
    );
    currentPetX = placement.petX;
    currentPetY = placement.petY;
    currentCenter = { x: placement.centerX, y: placement.centerY };
    dragGrabOffset = null;
    hitRects = [];

    win = new BrowserWindow({
      width: PET_WIN_WIDTH,
      height: PET_WIN_HEIGHT,
      x: placement.winX,
      y: placement.winY,
      title: '',
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: Boolean(settings.alwaysOnTop),
      show: false,
      ...(process.platform === 'darwin'
        ? { type: 'panel' }
        : { thickFrame: false, roundedCorners: false, backgroundColor: '#00000000' }),
      webPreferences: {
        preload: path.join(__dirname, '../preload/pet-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    });

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('render-process-gone', () => {
      scheduleRecreate(400);
    });
    win.on('unresponsive', () => {
      scheduleRecreate(2500);
    });
    win.on('responsive', () => {
      clearRecreateTimer();
    });

    interactive = false;
    applyIgnoreMouse(true);

    win.once('ready-to-show', () => {
      applyWindowPolicies(getSettings());
      emitLayout(true);
      if (powerPaused) {
        win.webContents.send('pet:power-state', { paused: true });
      }
      startWinHitTestLoop();
      if (smokeMode && win && !win.isDestroyed() && !win.isVisible()) {
        win.showInactive();
      }
    });

    win.on('closed', () => {
      stopWinHitTestLoop();
      win = null;
      interactive = false;
      dragGrabOffset = null;
      hitRects = [];
    });

    if (!screenListenersBound) {
      screenListenersBound = true;
      screen.on('display-metrics-changed', reclamp);
      screen.on('display-added', reclamp);
      screen.on('display-removed', reclamp);
    }

    win.loadFile(path.join(__dirname, '../renderer/pet/pet.html'));
    return win;
  }

  function setInteractive(flag) {
    if (!win || win.isDestroyed()) return;
    const next = Boolean(flag);
    if (IS_WIN32 && !next) return;
    if (interactive === next) return;
    interactive = next;
    applyIgnoreMouse(!next);
  }

  function setHitRects(rects) {
    if (!Array.isArray(rects)) {
      hitRects = [];
      return;
    }
    const clean = [];
    for (const r of rects.slice(0, 8)) {
      if (!r || !Number.isFinite(r.left) || !Number.isFinite(r.top) || !Number.isFinite(r.right) || !Number.isFinite(r.bottom)) {
        continue;
      }
      if (r.right <= r.left || r.bottom <= r.top) continue;
      clean.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    hitRects = clean;
    if (IS_WIN32) pollWinHitTest();
  }

  function beginDrag() {
    if (!win || win.isDestroyed()) return;
    const size = getSettings().size;
    const b = win.getBounds();
    const cx = b.x + currentPetX + size / 2;
    const cy = b.y + currentPetY + size / 2;
    currentCenter = { x: cx, y: cy };
    const cursor = screen.getCursorScreenPoint();
    dragGrabOffset = { x: cursor.x - cx, y: cursor.y - cy };
  }

  function dragToCursor() {
    if (!win || win.isDestroyed()) return;
    if (!dragGrabOffset) beginDrag();
    const size = getSettings().size;
    const cursor = screen.getCursorScreenPoint();
    const desired = {
      x: cursor.x - dragGrabOffset.x,
      y: cursor.y - dragGrabOffset.y
    };
    const placement = petBounds.resolvePlacementFromCenter(desired, size, screen.getAllDisplays());
    applyPlacement(placement, size);
  }

  function moveBy(dx, dy) {
    if (!win || win.isDestroyed()) return;
    const size = getSettings().size;
    const b = win.getBounds();
    const cx = b.x + currentPetX + size / 2 + Number(dx || 0);
    const cy = b.y + currentPetY + size / 2 + Number(dy || 0);
    const placement = petBounds.resolvePlacementFromCenter({ x: cx, y: cy }, size, screen.getAllDisplays());
    applyPlacement(placement, size);
  }

  function commitPosition() {
    dragGrabOffset = null;
    if (!win || win.isDestroyed()) return null;
    const size = getSettings().size;
    const b = win.getBounds();
    const center = {
      x: b.x + currentPetX + size / 2,
      y: b.y + currentPetY + size / 2
    };
    currentCenter = center;
    const pos = petBounds.computePositionFromCenter(center, size, screen.getAllDisplays());
    onPositionCommitted?.(pos);
    return pos;
  }

  function applySettings(settings) {
    if (!win || win.isDestroyed()) return;
    applyWindowPolicies(settings);
    if (dragGrabOffset) return;
    const placement = petBounds.computePlacementFromPosition(
      settings.position,
      settings.size,
      screen.getAllDisplays(),
      screen.getPrimaryDisplay()
    );
    const current = win.getBounds();
    if (
      Math.abs(current.x - placement.winX) > 1 ||
      Math.abs(current.y - placement.winY) > 1 ||
      Math.abs(currentPetX - placement.petX) > 1 ||
      Math.abs(currentPetY - placement.petY) > 1
    ) {
      applyPlacement(placement, settings.size);
    }
  }

  function send(channel, payload) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return false;
    win.webContents.send(channel, payload);
    return true;
  }

  function destroy() {
    clearRecreateTimer();
    stopWinHitTestLoop();
    if (screenListenersBound) {
      screenListenersBound = false;
      screen.removeListener('display-metrics-changed', reclamp);
      screen.removeListener('display-added', reclamp);
      screen.removeListener('display-removed', reclamp);
    }
    dragGrabOffset = null;
    hitRects = [];
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
    win = null;
  }

  return {
    PET_WIN_WIDTH,
    PET_WIN_HEIGHT,
    create,
    recreate,
    ensureAlive,
    reclamp,
    setPowerPaused,
    getWindow: () => win,
    getLayout: () => ({ petX: currentPetX, petY: currentPetY }),
    setInteractive,
    setHitRects,
    beginDrag,
    dragToCursor,
    moveBy,
    commitPosition,
    applySettings,
    send,
    destroy
  };
}

module.exports = {
  PET_WIN_WIDTH,
  PET_WIN_HEIGHT,
  createPetWindowManager
};
