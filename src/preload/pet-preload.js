/* Minimal preload bridge for the transparent desktop pet window. */
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('DafeiyuPetAPI', {
  getState: () => ipcRenderer.invoke('state:get'),
  patchSettings: patch => ipcRenderer.invoke('settings:patch', patch),
  setInteractive: interactive => ipcRenderer.send('pet:set-interactive', Boolean(interactive)),
  setHitRects: rects => ipcRenderer.send('pet:set-hit-rects', rects),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('pet:drag-move', { dx, dy }),
  dragEnd: () => ipcRenderer.invoke('pet:drag-end'),
  probeClick: () => ipcRenderer.invoke('pet:click-probe'),
  openHome: tab => ipcRenderer.invoke('home:open', tab),
  openExternal: url => ipcRenderer.invoke('app:open-external', url),
  writeClipboard: text => ipcRenderer.invoke('clipboard:write', text),
  lookupClipboardCa: () => ipcRenderer.invoke('ca:lookup-clipboard'),

  binanceStart: mode => ipcRenderer.invoke('finance:binance:start', mode),
  binancePeek: mode => ipcRenderer.invoke('finance:binance:peek', mode),
  gmgnStart: chain => ipcRenderer.invoke('finance:gmgn:start', chain),
  gmgnPeek: chain => ipcRenderer.invoke('finance:gmgn:peek', chain),

  markNewsRead: id => ipcRenderer.invoke('news:mark-read', id),
  markAllNewsRead: () => ipcRenderer.invoke('news:mark-all-read'),
  syncNews: () => ipcRenderer.invoke('news:sync'),

  onStateChanged: handler => subscribe('state:changed', handler),
  onNewsPush: handler => subscribe('news:push', handler),
  onNewsCleared: handler => subscribe('news:cleared', handler),
  onNewsRead: handler => subscribe('news:read', handler),
  onPriceAlert: handler => subscribe('price:alert', handler),
  onSmartMoneyEvent: handler => subscribe('smart-money:event', handler),
  onCaResult: handler => subscribe('ca:result', handler),
  onPetCommand: handler => subscribe('pet:command', handler),
  onPetLayout: handler => subscribe('pet:layout', handler),
  onPowerState: handler => subscribe('pet:power-state', handler)
});
