/* Main workspace & settings window ("大肥鱼的小屋"). */
const path = require('path');
const { BrowserWindow, shell } = require('electron');

function isAllowedExternalUrl(raw) {
  try {
    const parsed = new URL(String(raw || ''));
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function createHomeWindowManager({ isQuitting, onShow, smokeMode = false } = {}) {
  let win = null;
  let pendingTab = '';
  let needsResync = false;
  const BACKGROUND_THROTTLED_CHANNELS = new Set(['news:status', 'news:update', 'price:state']);

  function open(tab = '') {
    if (tab) pendingTab = String(tab);

    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      const wasHidden = !win.isVisible();
      win.show();
      win.focus();
      if (pendingTab) {
        win.webContents.send('home:navigate', pendingTab);
        pendingTab = '';
      }
      if (wasHidden) {
        win.webContents.send('home:visibility', { visible: true });
        if (needsResync) {
          needsResync = false;
          onShow?.();
        }
      }
      return win;
    }

    const iconPath = process.platform === 'win32'
      ? path.join(__dirname, '../../assets/icons/app-icon-win.ico')
      : path.join(__dirname, '../../assets/icons/app-icon-mac-256.png');

    win = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 940,
      minHeight: 640,
      title: '大肥鱼的小屋',
      icon: iconPath,
      show: false,
      ...(process.platform === 'darwin'
        ? {
            vibrancy: 'under-window',
            visualEffectState: 'active',
            titleBarStyle: 'hiddenInset',
            trafficLightPosition: { x: 18, y: 18 }
          }
        : {
            backgroundColor: '#f4f6fa',
            titleBarStyle: 'hidden',
            titleBarOverlay: {
              color: '#00000000',
              symbolColor: '#181c24',
              height: 54
            }
          }),
      webPreferences: {
        preload: path.join(__dirname, '../preload/home-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    if (process.platform !== 'darwin') {
      win.setMenuBarVisibility(false);
    }

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) {
        shell.openExternal(url).catch(() => {});
      }
      return { action: 'deny' };
    });

    win.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('file://')) {
        event.preventDefault();
        if (isAllowedExternalUrl(url)) {
          shell.openExternal(url).catch(() => {});
        }
      }
    });

    win.once('ready-to-show', () => {
      if (!win || win.isDestroyed()) return;
      win.show();
      if (!smokeMode) win.focus();
      if (pendingTab) {
        win.webContents.send('home:navigate', pendingTab);
        pendingTab = '';
      }
    });

    win.on('show', () => {
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
      win.webContents.send('home:visibility', { visible: true });
      if (needsResync) {
        needsResync = false;
        onShow?.();
      }
    });

    win.on('hide', () => {
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
      win.webContents.send('home:visibility', { visible: false });
    });

    win.on('close', event => {
      if (!isQuitting() && !smokeMode && win && !win.isDestroyed()) {
        event.preventDefault();
        win.hide();
      }
    });

    win.on('closed', () => {
      win = null;
      needsResync = false;
    });

    win.loadFile(path.join(__dirname, '../renderer/home/home.html'));
    return win;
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
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
    win = null;
  }

  function setTitle(title) {
    if (win && !win.isDestroyed()) {
      win.setTitle(String(title || '大肥鱼的小屋'));
    }
  }

  return {
    open,
    isVisible: () => Boolean(win && !win.isDestroyed() && win.isVisible()),
    getWindow: () => win,
    send,
    setTitle,
    destroy
  };
}

module.exports = {
  isAllowedExternalUrl,
  createHomeWindowManager
};
