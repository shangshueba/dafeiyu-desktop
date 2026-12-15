/* Minimal preload bridge for the main settings & workspace window ("大肥鱼的小屋"). */
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('DafeiyuHomeAPI', {
  getState: () => ipcRenderer.invoke('state:get'),
  patchSettings: patch => ipcRenderer.invoke('settings:patch', patch),
  resetPosition: preset => ipcRenderer.invoke('pet:reset-position', preset),
  playDemoAction: (action, chain) => ipcRenderer.invoke('pet:demo-action', { action, chain }),
  testContextDetection: () => ipcRenderer.invoke('context:test'),
  openExternal: url => ipcRenderer.invoke('app:open-external', url),
  writeClipboard: text => ipcRenderer.invoke('clipboard:write', text),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),

  binanceStatus: () => ipcRenderer.invoke('finance:binance:status'),
  binanceSave: payload => ipcRenderer.invoke('finance:binance:save', payload),
  binanceClear: () => ipcRenderer.invoke('finance:binance:clear'),
  binanceQuery: mode => ipcRenderer.invoke('finance:binance:finance', mode),

  gmgnStatus: () => ipcRenderer.invoke('finance:gmgn:status'),
  gmgnReport: () => ipcRenderer.invoke('finance:gmgn:report'),
  gmgnSave: payload => ipcRenderer.invoke('finance:gmgn:save', payload),
  gmgnClear: () => ipcRenderer.invoke('finance:gmgn:clear'),
  gmgnTest: () => ipcRenderer.invoke('finance:gmgn:test'),

  newsSync: () => ipcRenderer.invoke('news:sync'),
  newsMarkRead: id => ipcRenderer.invoke('news:mark-read', id),
  newsMarkAllRead: () => ipcRenderer.invoke('news:mark-all-read'),
  newsReplay: id => ipcRenderer.invoke('news:replay', id),
  newsDemoPush: () => ipcRenderer.invoke('news:demo-push'),

  priceAddRule: rule => ipcRenderer.invoke('price:add-rule', rule),
  priceToggleRule: id => ipcRenderer.invoke('price:toggle-rule', id),
  priceDeleteRule: id => ipcRenderer.invoke('price:delete-rule', id),
  priceSetSymbols: symbols => ipcRenderer.invoke('price:set-symbols', symbols),
  priceDemoAlert: direction => ipcRenderer.invoke('price:demo-alert', direction),

  smartMoneyAddWallet: wallet => ipcRenderer.invoke('smart-money:add-wallet', wallet),
  smartMoneyImportWallets: payload => ipcRenderer.invoke('smart-money:import-wallets', payload),
  smartMoneyUpdateWallet: payload => ipcRenderer.invoke('smart-money:update-wallet', payload),
  smartMoneyDeleteWallet: id => ipcRenderer.invoke('smart-money:delete-wallet', id),
  smartMoneyClearEvents: () => ipcRenderer.invoke('smart-money:clear-events'),
  smartMoneyDemoEvent: side => ipcRenderer.invoke('smart-money:demo-event', side),
  smartMoneyReconnect: () => ipcRenderer.invoke('smart-money:reconnect'),

  caLookup: input => ipcRenderer.invoke('ca:lookup', input),
  caLookupClipboard: () => ipcRenderer.invoke('ca:lookup-clipboard'),

  skinsImportDialog: () => ipcRenderer.invoke('skins:import-dialog'),
  skinsSetActive: skinId => ipcRenderer.invoke('skins:set-active', skinId),

  onStateChanged: handler => subscribe('state:changed', handler),
  onNewsUpdate: handler => subscribe('news:update', handler),
  onNewsStatus: handler => subscribe('news:status', handler),
  onPriceState: handler => subscribe('price:state', handler),
  onSmartMoneyState: handler => subscribe('smart-money:state', handler),
  onNavigateTab: handler => subscribe('home:navigate', handler),
  onVisibilityChanged: handler => subscribe('home:visibility', handler)
});
