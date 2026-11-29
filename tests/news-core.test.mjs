import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const newsCore = require('../src/shared/news-core');

test('news-core: normalizes both WS and REST items and merges without losing read state', () => {
  const wsItem = newsCore.normalizeNewsItem({
    source_name: 'Tree News',
    news_title: 'BINANCE LISTS NEW TOKEN',
    coins_included: ['btc', 'sol'],
    url: 'https://eqn.news/main/17500',
    timestamp: 1795700000
  });
  assert.equal(wsItem.id, 'eqn:17500');
  assert.equal(wsItem.no, 17500);
  assert.deepEqual(wsItem.coins, ['BTC', 'SOL']);
  wsItem.read = true;

  const restItem = newsCore.normalizeNewsItem({
    no: 17500,
    time: '2026-11-26T20:00:00.000Z',
    channels: ['main', 'binance'],
    source: 'Tree News',
    zh: '币安上线新代币',
    en: 'BINANCE LISTS NEW TOKEN',
    coins: ['BTC', 'SOL'],
    url: 'https://eqn.news/main/17500',
    source_url: 'https://x.com/TreeNewsFeed/status/123',
    ai: { summary: { points: [{ zh: '现货将于今日上线。' }] } }
  });

  const idx = newsCore.findSameItemIndex([wsItem], restItem);
  assert.equal(idx, 0);

  const merged = newsCore.mergeNewsItem(wsItem, restItem);
  assert.equal(merged.displayTitle, '币安上线新代币');
  assert.equal(merged.aiSummary, '现货将于今日上线。');
  assert.equal(merged.sourceUrl, 'https://x.com/TreeNewsFeed/status/123');
  assert.equal(merged.read, true);
  assert.deepEqual(merged.channels, ['main', 'binance']);
});

test('news-core: evaluates channel, block keywords, and highlight urgency', () => {
  const item = newsCore.normalizeNewsItem({
    no: 100,
    channels: ['binance'],
    source: 'Binance EN',
    zh: '币安上线 SOL 新交易对',
    coins: ['SOL']
  });

  assert.equal(newsCore.evaluateNewsItem(item, { newsChannels: ['tradfi'] }).deliver, false);
  assert.equal(newsCore.evaluateNewsItem(item, { newsChannels: ['binance'], newsBlockKeywords: ['交易对'] }).deliver, false);

  const urgent = newsCore.evaluateNewsItem(item, {
    newsChannels: ['main', 'binance'],
    newsHighlightKeywords: ['SOL', '黑客'],
    newsBlockKeywords: []
  });
  assert.equal(urgent.deliver, true);
  assert.equal(urgent.priority, 'urgent');
  assert.deepEqual(urgent.matchedKeywords, ['SOL']);
});
