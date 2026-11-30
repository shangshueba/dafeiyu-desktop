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

test('news-core: extracts tweet IDs, normalizes Tree News tweets, and deduplicates cross-source arrivals', () => {
  assert.equal(newsCore.extractTweetId('https://x.com/cz_binance/status/2126998688317034870#'), '2126998688317034870');
  assert.equal(newsCore.extractTweetId('https://eqn.news/monitor/18535'), '');

  assert.equal(newsCore.normalizeTreeNewsItem({
    source: 'Twitter',
    title: 'CoinDesk (@CoinDesk): Something',
    url: 'https://x.com/CoinDesk/status/2127417673000649125#'
  }), null);

  const treeTweet = newsCore.normalizeTreeNewsItem({
    source: 'Twitter',
    title: 'Yi He (@heyibinance): Build BNB together!',
    url: 'https://x.com/heyibinance/status/2127068292150075632#',
    time: 1796050000300,
    info: { isQuote: true },
    suggestions: [{ coin: 'BNB' }]
  });
  assert.ok(treeTweet);
  assert.equal(treeTweet.id, 'tweet:2127068292150075632');
  assert.equal(treeTweet.tweetId, '2127068292150075632');
  assert.deepEqual(treeTweet.channels, ['cz']);
  assert.equal(treeTweet.source, 'Heyibinance [quote]');
  assert.equal(treeTweet.displayTitle, 'Build BNB together!');
  assert.equal(treeTweet.url, 'https://x.com/heyibinance/status/2127068292150075632');
  assert.deepEqual(treeTweet.coins, ['BNB']);

  const eqnLater = newsCore.normalizeNewsItem({
    no: 18599,
    time: '2026-11-30T14:46:46.000Z',
    channels: ['cz'],
    source: 'Heyibinance [quote]',
    zh: '一起建设 BNB！',
    en: 'Build BNB together!',
    coins: ['BNB'],
    url: 'https://eqn.news/monitor/18599',
    source_url: 'https://x.com/heyibinance/status/2127068292150075632'
  });
  assert.equal(eqnLater.tweetId, '2127068292150075632');
  assert.equal(newsCore.findSameItemIndex([treeTweet], eqnLater), 0);

  const merged = newsCore.mergeNewsItem(treeTweet, eqnLater);
  assert.equal(merged.no, 18599);
  assert.equal(merged.displayTitle, '一起建设 BNB！');
  assert.equal(merged.url, 'https://eqn.news/monitor/18599');
  assert.equal(merged.sourceUrl, 'https://x.com/heyibinance/status/2127068292150075632');
});

test('news-core: detectTweetAvatar maps CZ, Yi He, and Elon Musk items accurately', () => {
  assert.equal(newsCore.detectTweetAvatar({
    channels: ['cz'],
    source: 'CZ_Binance',
    url: 'https://eqn.news/monitor/18453',
    sourceUrl: 'https://x.com/cz_binance/status/2127000000000000001'
  }), 'cz');

  assert.equal(newsCore.detectTweetAvatar({
    channels: ['cz'],
    source: 'Heyibinance [quote]',
    url: 'https://eqn.news/monitor/18535',
    sourceUrl: 'https://x.com/heyibinance/status/2127369093300000001'
  }), 'heyi');

  assert.equal(newsCore.detectTweetAvatar({
    channels: ['cz'],
    source: 'Heyibinance X Follow New',
    url: 'https://eqn.news/monitor/18460',
    sourceUrl: ''
  }), 'heyi');

  assert.equal(newsCore.detectTweetAvatar({
    channels: ['elon'],
    source: 'ElonMusk',
    url: 'https://x.com/elonmusk/status/2127000000000000002'
  }), 'elon');

  assert.equal(newsCore.detectTweetAvatar({
    channels: ['binance'],
    source: 'Binance EN',
    url: 'https://eqn.news/monitor/18580'
  }), '');
});
