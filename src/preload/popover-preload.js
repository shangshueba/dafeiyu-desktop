/* Minimal preload bridge for the status-bar popover panel. */
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('DafeiyuPopoverAPI', {
  getState: () => ipcRenderer.invoke('state:get'),
  patchSettings: patch => ipcRenderer.invoke('settings:patch', patch),
  quickCommand: command => ipcRenderer.invoke('popover:command', command),
  resetPosition: () => ipcRenderer.invoke('pet:reset-position', 'right'),
  setSkin: skinId => ipcRenderer.invoke('skins:set-active', skinId),
  openHome: tab => ipcRenderer.invoke('home:open', tab),
  hidePopover: () => ipcRenderer.invoke('popover:hide'),
  quitApp: () => ipcRenderer.invoke('app:quit'),

  onStateChanged: handler => subscribe('state:changed', handler),
  onNewsStatus: handler => subscribe('news:status', handler),
  onPriceState: handler => subscribe('price:state', handler)
});
