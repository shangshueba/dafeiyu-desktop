/* BetterDisplay-inspired macOS Liquid Glass / translucent tray popover window. */
const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { POPOVER_WIDTH, POPOVER_HEIGHT, computePopoverPosition } = require('../shared/popover-bounds');

function createTrayPopoverManager({ onShow, smokeMode = false } = {}) {
  let win = null;
  let lastBlurAt = 0;
  let needsResync = false;
  const BACKGROUND_THROTTLED_CHANNELS = new Set(['news:status', 'price:state']);

  function computePosition(trayBounds) {
    const cursorPoint = screen.getCursorScreenPoint();
    const refPoint = trayBounds && trayBounds.width > 0 ? trayBounds : { x: cursorPoint.x, y: cursorPoint.y, width: 1, height: 1 };
    const display = screen.getDisplayMatching(refPoint) || screen.getPrimaryDisplay();
    return computePopoverPosition({
      trayBounds,
      cursorPoint,
      workArea: display.workArea,
      platform: process.platform
    });
  }

  function ensureWindow() {
    if (win && !win.isDestroyed()) return win;

    win = new BrowserWindow({
      width: POPOVER_WIDTH,
      height: POPOVER_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      hasShadow: true,
      ...(process.platform === 'darwin'
        ? { vibrancy: 'popover', visualEffectState: 'active', roundedCorners: true }
        : { backgroundColor: '#00000000' }),
      webPreferences: {
        preload: path.join(__dirname, '../preload/popover-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());

    if (process.platform === 'darwin') {
      win.setAlwaysOnTop(true, 'pop-up-menu');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } else {
      win.setAlwaysOnTop(true, 'screen-saver');
    }

    win.on('blur', () => {
      if (!smokeMode && win && !win.isDestroyed() && win.isVisible()) {
        lastBlurAt = Date.now();
        win.hide();
      }
    });

    win.on('closed', () => {
      win = null;
    });

    win.loadFile(path.join(__dirname, '../renderer/popover/popover.html'));
    return win;
  }

  function show(trayBounds) {
    const target = ensureWindow();
    const { x, y } = computePosition(trayBounds);
    target.setBounds({ x, y, width: POPOVER_WIDTH, height: POPOVER_HEIGHT });
    if (target.webContents.isLoading()) {
      target.once('ready-to-show', () => {
        if (!target.isDestroyed()) {
          target.show();
          if (!smokeMode) target.focus();
          if (needsResync) {
            needsResync = false;
            onShow?.();
          }
        }
      });
    } else {
      target.show();
      if (!smokeMode) target.focus();
      if (needsResync) {
        needsResync = false;
        onShow?.();
      }
    }
    return target;
  }

  function hide() {
    if (win && !win.isDestroyed() && win.isVisible()) {
      win.hide();
    }
  }

  function toggle(trayBounds) {
    if (win && !win.isDestroyed() && win.isVisible()) {
      hide();
      return;
    }
    // Clicking the tray icon triggers blur just before click fires.
    if (Date.now() - lastBlurAt < 250) {
      return;
    }
    show(trayBounds);
  }

  function send(channel, payload) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return false;
    if (BACKGROUND_THROTTLED_CHANNELS.has(channel) && !win.isVisible()) {
      needsResync = true;
      return false;
    }
    win.webContents.send(channel, payload);
    return true;
  }

  function destroy() {
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  return {
    POPOVER_WIDTH,
    POPOVER_HEIGHT,
    ensureWindow,
    show,
    hide,
    toggle,
    send,
    getWindow: () => win,
    destroy
  };
}

module.exports = {
  POPOVER_WIDTH,
  POPOVER_HEIGHT,
  createTrayPopoverManager
};
