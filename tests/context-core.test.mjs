import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { classifyContext } = require('../src/shared/context-core');
const { WIN_PS_SCRIPT, detectActiveContext } = require('../src/main/context-detector');

test('context-core: identifies GMGN urls and extracts chains accurately', () => {
  const sol = classifyContext({ appName: 'Google Chrome', url: 'https://gmgn.ai/sol/token/So11111111111111111111111111111111111111112' });
  assert.equal(sol.kind, 'gmgn');
  assert.equal(sol.chain, 'sol');
  assert.equal(sol.source, 'url');

  const bsc = classifyContext({ appName: 'Microsoft Edge', url: 'www.gmgn.ai/?chain=bsc' });
  assert.equal(bsc.kind, 'gmgn');
  assert.equal(bsc.chain, 'bsc');

  const eth = classifyContext({ url: 'https://gmgn.ai/ethereum/address/0x1111111111111111111111111111111111111111' });
  assert.equal(eth.kind, 'gmgn');
  assert.equal(eth.chain, 'eth');
});

test('context-core: matches Binance web and desktop apps while rejecting lookalike domains', () => {
  const web = classifyContext({ url: 'https://www.binance.com/zh-CN/trade/BTC_USDT' });
  assert.equal(web.kind, 'binance');
  assert.equal(web.source, 'url');

  const appMac = classifyContext({ appName: 'Binance', bundleId: 'com.binance.binance-desktop' });
  assert.equal(appMac.kind, 'binance');
  assert.equal(appMac.source, 'app');

  const appWin = classifyContext({ processName: 'Binance.exe' });
  assert.equal(appWin.kind, 'binance');
  assert.equal(appWin.source, 'app');

  const fake = classifyContext({ url: 'https://binance.com.evil-site.org/trade' });
  assert.equal(fake.kind, 'other');

  const fake2 = classifyContext({ url: 'https://fakegmgn.ai/sol' });
  assert.equal(fake2.kind, 'other');
});

test('context-core: falls back to title classification when URL unavailable and propagates permission error', () => {
  const titleFallback = classifyContext({
    appName: 'Firefox',
    title: 'GMGN - SOL Meme Trading',
    permissionError: 'automation'
  });
  assert.equal(titleFallback.kind, 'gmgn');
  assert.equal(titleFallback.chain, 'sol');
  assert.equal(titleFallback.degraded, true);
  assert.equal(titleFallback.permissionError, 'automation');
});

test('context-detector: win32 passes Bypass + DAFEIYU_OWN_PID, parses browsers & Binance.exe, and bounds UIA traversal', async () => {
  assert.match(WIN_PS_SCRIPT, /ControlType\]::Document/);
  assert.match(WIN_PS_SCRIPT, /DAFEIYU_OWN_PID/);
  assert.match(WIN_PS_SCRIPT, /firefox/);

  const calls = [];
  const fakeExec = (cmd, args, opts, cb) => {
    calls.push({ cmd, args, opts });
    if (calls.length === 1) {
      cb(null, JSON.stringify({
        appName: 'chrome',
        processName: 'chrome',
        title: 'GMGN - SOL Meme',
        url: 'https://gmgn.ai/sol/token/So11111111111111111111111111111111111111112'
      }));
    } else if (calls.length === 2) {
      cb(null, JSON.stringify({
        appName: 'firefox',
        processName: 'firefox',
        title: 'BTC/USDT | Binance Spot',
        url: 'https://www.binance.com/zh-CN/trade/BTC_USDT'
      }));
    } else {
      cb(null, JSON.stringify({
        appName: 'Binance',
        processName: 'Binance',
        title: 'Binance Desktop',
        url: ''
      }));
    }
  };

  const r1 = await detectActiveContext({ platform: 'win32', execFileFn: fakeExec });
  assert.equal(r1.kind, 'gmgn');
  assert.equal(r1.chain, 'sol');
  assert.equal(r1.source, 'url');
  assert.equal(calls[0].cmd, 'powershell.exe');
  assert.ok(calls[0].args.includes('-ExecutionPolicy'));
  assert.ok(calls[0].args.includes('Bypass'));
  assert.equal(calls[0].opts.env.DAFEIYU_OWN_PID, String(process.pid));
  assert.equal(calls[0].opts.timeout, 3500);

  const r2 = await detectActiveContext({ platform: 'win32', execFileFn: fakeExec });
  assert.equal(r2.kind, 'binance');
  assert.equal(r2.source, 'url');

  const r3 = await detectActiveContext({ platform: 'win32', execFileFn: fakeExec });
  assert.equal(r3.kind, 'binance');
  assert.equal(r3.source, 'app');
});
