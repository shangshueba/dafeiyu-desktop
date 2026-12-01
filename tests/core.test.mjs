import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../src/shared/core');
const i18n = require('../src/shared/i18n');
const soundEngine = require('../src/renderer/common/sound-engine');

test('core: sanitizes settings with safe bounds and defaults', () => {
  const defaults = core.sanitizeSettings({});
  assert.equal(defaults.launchAtLogin, true);
  assert.equal(defaults.language, 'zh');
  assert.equal(defaults.uiTheme, 'obsidian');
  assert.equal(defaults.caAutoClipboard, false);
  assert.equal(defaults.notificationVolume, 80);
  assert.equal(defaults.tweetSound, 'radar');
  assert.equal(defaults.newsSound, 'chime');
  assert.equal(defaults.alertSound, 'coin');
  assert.equal(defaults.smartMoneySound, 'siren');
  assert.equal(defaults.smartMoneyEnabled, true);
  assert.deepEqual(defaults.smartMoneyEvmChains, ['bsc', 'eth', 'base', 'hyperevm', 'robinhood', 'elysium', 'xlayer']);
  assert.deepEqual(defaults.smartMoneyWallets, []);

  const s = core.sanitizeSettings({
    size: 999,
    energy: 'unknown',
    language: 'fr',
    uiTheme: 'neon-pink',
    caAutoClipboard: true,
    notificationVolume: 150,
    tweetSound: 'bogus',
    newsSound: 'siren',
    alertSound: 'none',
    clickMode: 'invalid',
    newsBubbleSeconds: 1,
    skinId: '../bad',
    newsChannels: ['main', 'unknown', 'binance'],
    position: { displayId: '123', relX: 2.5, relY: -1 }
  });
  assert.equal(s.size, 280);
  assert.equal(s.energy, 'gentle');
  assert.equal(s.language, 'zh');
  assert.equal(s.uiTheme, 'obsidian');
  assert.equal(s.caAutoClipboard, true);
  assert.equal(s.notificationVolume, 100);
  assert.equal(s.tweetSound, 'radar');
  assert.equal(s.newsSound, 'siren');
  assert.equal(s.alertSound, 'none');
  assert.equal(core.sanitizeSettings({ notificationVolume: -20 }).notificationVolume, 0);
  assert.equal(s.clickMode, 'auto');
  assert.equal(s.newsBubbleSeconds, 3);
  assert.equal(s.skinId, 'dafeiyu');
  assert.deepEqual(s.newsChannels, ['main', 'binance']);
  assert.deepEqual(s.position, { displayId: '123', relX: 1, relY: 0 });
  assert.equal(core.sanitizeSettings({ language: 'en' }).language, 'en');
  assert.equal(core.sanitizeSettings({ uiTheme: 'emerald' }).uiTheme, 'emerald');
});

test('i18n: zh and en dictionaries share keys and interpolate variables', () => {
  const zhKeys = Object.keys(i18n.STRINGS.zh).sort();
  const enKeys = Object.keys(i18n.STRINGS.en).sort();
  assert.deepEqual(enKeys, zhKeys);
  assert.equal(i18n.t('en', 'nav.room'), 'Pet Room');
  assert.equal(i18n.t('zh', 'news.secondsVal', { n: 8 }), '8 秒');
  assert.equal(i18n.t('en', 'news.secondsVal', { n: 8 }), '8s');
});

test('core: clickActionForContext honors auto routing and fixed overrides', () => {
  const s = core.sanitizeSettings({ clickMode: 'auto', clickGmgn: 'gmgn', clickBinance: 'binance', clickOther: 'companion' });
  assert.equal(core.clickActionForContext(s, { kind: 'gmgn' }), 'gmgn');
  assert.equal(core.clickActionForContext(s, { kind: 'binance' }), 'binance');
  assert.equal(core.clickActionForContext(s, { kind: 'other' }), 'companion');

  const fixed = core.patchSettings(s, { clickMode: 'binance' });
  assert.equal(core.clickActionForContext(fixed, { kind: 'gmgn' }), 'binance');
});

test('core: speaker shuffles phrases without immediate repeat', () => {
  const speak = core.createSpeaker(() => 0.42);
  const first = speak('idle');
  const second = speak('idle');
  assert.ok(first.length > 0 && second.length > 0);
  assert.notEqual(first, second);
});

test('sound-engine: presets match core list and volume curve is clear without clipping', () => {
  const expectedAudible = core.SOUND_PRESETS.filter(p => p !== 'none');
  assert.deepEqual([...soundEngine.PRESETS], expectedAudible);
  assert.equal(soundEngine.volumeToGain(0), 0);
  assert.equal(soundEngine.volumeToGain(-10), 0);
  assert.ok(soundEngine.volumeToGain(80) > 0.6);
  assert.ok(soundEngine.volumeToGain(100) <= 1.0);
});
