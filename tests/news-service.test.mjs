import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  FAST_FEED_URL,
  REST_BASE,
  createNewsService
} = require('../src/main/news-service');
const newsCore = require('../src/shared/news-core');

function createHeaders(map = {}) {
  const lower = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    get: name => lower.get(String(name).toLowerCase()) ?? null
  };
}

test('news-service: pollFast sends If-None-Match ETag, skips 304 without redundant status events, and pushes cz items before disk persist', async t => {
  const events = [];
  const calls = [];
  let statusEvents = 0;
  let phase = 1;

  const historyStore = {
    read: () => ({ items: [] }),
    write: payload => {
      events.push({ type: 'persist', count: payload.items.length });
    }
  };

  const service = createNewsService({
    historyStore,
    persistDebounceMs: 0,
    now: () => Date.parse('2026-11-29T00:01:00.000Z'),
    getSettings: () => ({
      newsEnabled: true,
      newsChannels: ['main', 'cz'],
      newsHighlightKeywords: [],
      newsBlockKeywords: []
    }),
    fetcher: async (url, init = {}) => {
      calls.push({ url, headers: init.headers || {} });
      if (phase === 1) {
        return {
          ok: true,
          status: 200,
          headers: createHeaders({ etag: 'W/"etag-v1"' }),
          json: async () => ({
            items: [{
              no: 20001,
              time: '2026-11-29T00:00:00.000Z',
              channels: ['cz'],
              source: 'CZ_Binance',
              zh: '测试快讯 1',
              url: 'https://eqn.news/monitor/20001'
            }]
          })
        };
      }
      if (phase === 2) {
        return {
          ok: false,
          status: 304,
          headers: createHeaders({ etag: 'W/"etag-v1"' })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: createHeaders({ etag: 'W/"etag-v2"' }),
        json: async () => ({
          items: [{
            no: 20002,
            time: '2026-11-29T00:00:05.000Z',
            channels: ['cz'],
            source: 'Heyibinance',
            zh: '何一发推测试',
            url: 'https://eqn.news/monitor/20002'
          }]
        })
      };
    }
  });
  t.after(() => service.stop());

  service.on('push', entry => {
    events.push({ type: 'push', no: entry.item.no, channels: entry.item.channels });
  });
  service.on('status', () => {
    statusEvents++;
  });

  const r1 = await service.pollFast({ silent: false });
  assert.equal(r1.synced, true);
  assert.equal(r1.added, 1);
  assert.equal(calls[0].url, FAST_FEED_URL);
  assert.equal(calls[0].headers['If-None-Match'], undefined);
  assert.deepEqual(events.map(e => e.type), ['push', 'persist']);
  const countAfterFirst = statusEvents;
  assert.equal(countAfterFirst, 1);

  phase = 2;
  const r2 = await service.pollFast({ silent: false });
  assert.equal(r2.synced, true);
  assert.equal(r2.notModified, true);
  assert.equal(r2.added, 0);
  assert.equal(calls[1].headers['If-None-Match'], 'W/"etag-v1"');
  assert.equal(statusEvents, countAfterFirst);

  phase = 3;
  const r3 = await service.pollFast({ silent: false });
  assert.equal(r3.synced, true);
  assert.equal(r3.added, 1);
  assert.equal(calls[2].headers['If-None-Match'], 'W/"etag-v1"');
  assert.equal(service.getState().items[0].no, 20002);
  assert.equal(statusEvents, countAfterFirst + 1);
});

test('news-service: debounced persistence flushes pending items on stop', async t => {
  let writes = 0;
  const service = createNewsService({
    historyStore: { read: () => ({ items: [] }), write: () => { writes++; } },
    persistDebounceMs: 5000,
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main'] })
  });
  t.after(() => service.stop());

  service.ingestItems([
    { no: 30001, time: '2026-11-29T00:00:00.000Z', channels: ['main'], source: 'EQN', zh: '测试去抖 1' },
    { no: 30002, time: '2026-11-29T00:00:01.000Z', channels: ['main'], source: 'EQN', zh: '测试去抖 2' }
  ]);
  assert.equal(writes, 0);
  service.stop();
  assert.equal(writes, 1);
});

test('news-service: HTTP 429 Retry-After pauses fast polling until backoff expires', async t => {
  let clock = 100000;
  let fetchCount = 0;

  const service = createNewsService({
    historyStore: { read: () => ({ items: [] }), write: () => {} },
    getSettings: () => ({ newsEnabled: true, newsChannels: ['cz'] }),
    now: () => clock,
    fetcher: async () => {
      fetchCount++;
      if (fetchCount === 1) {
        return {
          ok: false,
          status: 429,
          headers: createHeaders({ 'retry-after': '15' })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: createHeaders({}),
        json: async () => ({ items: [] })
      };
    }
  });
  t.after(() => service.stop());

  const first = await service.pollFast();
  assert.equal(first.synced, false);
  assert.equal(first.rateLimited, true);
  assert.equal(fetchCount, 1);

  clock += 5000;
  const blocked = await service.pollFast();
  assert.equal(blocked.synced, false);
  assert.equal(blocked.rateLimited, true);
  assert.equal(fetchCount, 1);

  clock += 11000;
  const resumed = await service.pollFast();
  assert.equal(resumed.synced, true);
  assert.equal(fetchCount, 2);
});

test('news-service: syncNow covers all subscribed channels without capping at 6', async t => {
  const fetchedUrls = [];
  const service = createNewsService({
    historyStore: { read: () => ({ items: [] }), write: () => {} },
    getSettings: () => ({
      newsEnabled: true,
      newsChannels: ['main', 'binance', 'tradfi', 'cz', 'elon', 'korea', 'tier2', 'tier3']
    }),
    fetcher: async url => {
      fetchedUrls.push(url);
      return {
        ok: true,
        status: 200,
        headers: createHeaders({}),
        json: async () => ({ items: [] })
      };
    }
  });
  t.after(() => service.stop());

  const res = await service.syncNow({ silent: true });
  assert.equal(res.synced, true);
  assert.equal(fetchedUrls.length, 8);
  assert.ok(fetchedUrls.some(u => u.includes('channel=tier3')));
  assert.ok(fetchedUrls.some(u => u.includes('channel=cz')));
});

test('news-service: filters out unsubscribed channels and never replays seen evicted items across restarts', async t => {
  let persisted = { items: [], seenIds: [], readAllBeforeMs: 0 };
  const baseNow = Date.parse('2026-11-30T12:00:00.000Z');
  const historyStore = {
    read: () => persisted,
    write: payload => {
      persisted = structuredClone(payload);
    }
  };

  const service1 = createNewsService({
    historyStore,
    persistDebounceMs: 0,
    now: () => baseNow,
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'binance', 'cz'] })
  });
  const pushes1 = [];
  service1.on('push', e => pushes1.push(e.item.id));

  // Unsubscribed channels like elon/pricechange should be completely ignored.
  const bulk = [];
  for (let i = 0; i < 210; i++) {
    bulk.push({
      no: 50000 + i,
      time: new Date(baseNow - (i + 1) * 1000).toISOString(),
      channels: ['elon', 'pricechange'],
      source: 'Elon',
      zh: `未订阅消息 ${i}`
    });
  }
  bulk.push({
    no: 60001,
    time: new Date(baseNow - 30000).toISOString(),
    channels: ['binance'],
    source: 'Binance EN',
    zh: '币安重要公告'
  });
  service1.ingestItems(bulk, { silent: false });
  assert.deepEqual(pushes1, ['eqn:60001']);
  assert.equal(service1.getState().items.length, 1);

  // Fill subscribed items past MAX_HISTORY (200) to evict eqn:60001 from items while keeping its ID in seenIds.
  const overflow = [];
  for (let i = 0; i < 205; i++) {
    overflow.push({
      no: 70000 + i,
      time: new Date(baseNow + (i + 1) * 100).toISOString(),
      channels: ['main'],
      source: 'EQN',
      zh: `主频道新消息 ${i}`
    });
  }
  service1.ingestItems(overflow, { silent: true });
  assert.equal(service1.getState().items.length, 200);
  assert.equal(service1.getState().items.some(x => x.id === 'eqn:60001'), false);
  service1.stop();

  // Recreate service after restart and ingest evicted eqn:60001 again: must NOT push!
  const service2 = createNewsService({
    historyStore,
    persistDebounceMs: 0,
    now: () => baseNow + 60000,
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'binance', 'cz'] })
  });
  t.after(() => service2.stop());
  const pushes2 = [];
  service2.on('push', e => pushes2.push(e.item.id));
  service2.ingestItems([
    {
      no: 60001,
      time: new Date(baseNow - 30000).toISOString(),
      channels: ['binance'],
      source: 'Binance EN',
      zh: '币安重要公告'
    }
  ], { silent: false });
  assert.deepEqual(pushes2, []);
});

test('news-service: markAllRead persists watermark and suppresses historical items even when unseen', async t => {
  let clock = Date.parse('2026-11-30T12:00:00.000Z');
  let persisted = { items: [], seenIds: [], readAllBeforeMs: 0 };
  const historyStore = {
    read: () => persisted,
    write: payload => {
      persisted = structuredClone(payload);
    }
  };

  const service1 = createNewsService({
    historyStore,
    persistDebounceMs: 5000,
    now: () => clock,
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'binance'] })
  });
  let readAllEvents = 0;
  service1.on('read-all', () => { readAllEvents++; });

  service1.ingestItems([
    { no: 80001, time: new Date(clock - 10000).toISOString(), channels: ['binance'], source: 'Binance', zh: '旧快讯 1' }
  ], { silent: false });
  assert.equal(service1.getStatus().unreadCount, 1);

  service1.markAllRead();
  assert.equal(readAllEvents, 1);
  assert.equal(persisted.readAllBeforeMs, clock);
  assert.equal(service1.getStatus().unreadCount, 0);
  service1.stop();

  // After restart, an unseen item from before markAllRead (even within 15m window) must stay read and silent.
  clock += 60000;
  const service2 = createNewsService({
    historyStore,
    persistDebounceMs: 0,
    now: () => clock,
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'binance'] })
  });
  t.after(() => service2.stop());
  const pushes2 = [];
  service2.on('push', e => pushes2.push(e.item.id));

  service2.ingestItems([
    { no: 80002, time: new Date(clock - 120000).toISOString(), channels: ['binance'], source: 'Binance', zh: '更早未拉到的旧快讯' },
    { no: 80003, time: new Date(clock - 5000).toISOString(), channels: ['binance'], source: 'Binance', zh: '真正的最新快讯' }
  ], { silent: false });

  assert.deepEqual(pushes2, ['eqn:80003']);
  assert.equal(service2.getState().items.find(i => i.id === 'eqn:80002')?.read, true);
  assert.equal(service2.getState().items.find(i => i.id === 'eqn:80003')?.read, false);
});

test('news-service: unseen items older than maxPopupAgeMs are stored silently without popup', async t => {
  const clock = Date.parse('2026-11-30T20:30:00.000Z');
  const service = createNewsService({
    historyStore: { read: () => ({ items: [] }), write: () => {} },
    now: () => clock,
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'binance'] })
  });
  t.after(() => service.stop());

  const pushes = [];
  service.on('push', e => pushes.push(e.item.id));

  service.ingestItems([
    { no: 90001, time: '2026-11-30T14:00:00.000Z', channels: ['binance'], source: 'Binance EN', zh: 'SAFU更新：调整基金持仓' },
    { no: 90002, time: '2026-11-30T20:28:00.000Z', channels: ['binance'], source: 'Binance EN', zh: '刚刚的公告' }
  ], { silent: false });

  assert.deepEqual(pushes, ['eqn:90002']);
  assert.equal(service.getState().items.find(i => i.id === 'eqn:90001')?.read, true);
  assert.equal(service.getState().items.find(i => i.id === 'eqn:90002')?.read, false);
});

test('news-service: refreshConfig does not trigger non-silent replay when non-channel settings change', async t => {
  let lang = 'zh';
  let fetches = 0;
  const service = createNewsService({
    historyStore: { read: () => ({ items: [] }), write: () => {} },
    offlineMode: false,
    now: () => Date.parse('2026-11-30T20:30:00.000Z'),
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'binance'], language: lang }),
    fetcher: async () => {
      fetches++;
      return {
        ok: true,
        status: 200,
        headers: createHeaders({}),
        json: async () => ({
          items: [{ no: 91001, time: '2026-11-30T20:29:00.000Z', channels: ['binance'], source: 'Binance', zh: '同步新闻' }]
        })
      };
    }
  });
  t.after(() => service.stop());

  const pushes = [];
  service.on('push', e => pushes.push(e.item.id));
  service.start();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(pushes.length, 0); // start() sync is silent
  const fetchesAfterStart = fetches;

  lang = 'en';
  service.refreshConfig();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(fetches, fetchesAfterStart);
  assert.equal(pushes.length, 0);
});

test('news-service: Tree tweet pushes first and later eqn REST copy merges without duplicate push', async t => {
  const clock = Date.parse('2026-11-30T15:00:05.000Z');
  const service = createNewsService({
    historyStore: { read: () => ({ items: [] }), write: () => {} },
    persistDebounceMs: 0,
    now: () => clock,
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'cz'], newsHighlightKeywords: [] })
  });
  t.after(() => service.stop());

  const pushes = [];
  service.on('push', e => pushes.push(e.item));

  const treeTweet = newsCore.normalizeTreeNewsItem({
    source: 'Twitter',
    title: 'CZ 🔶 BNB (@cz_binance): Keep building.',
    url: 'https://x.com/cz_binance/status/2127500000000000001#',
    time: clock - 4500,
    suggestions: [{ coin: 'BNB' }]
  });
  const first = service.ingestItems([treeTweet], { defaultChannel: 'cz', silent: false });
  assert.equal(first.added, 1);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].tweetId, '2127500000000000001');

  const second = service.ingestItems([{
    no: 19100,
    time: new Date(clock).toISOString(),
    channels: ['cz'],
    source: 'CZ_Binance',
    zh: '继续建设。',
    en: 'Keep building.',
    coins: ['BNB'],
    url: 'https://eqn.news/monitor/19100',
    source_url: 'https://x.com/cz_binance/status/2127500000000000001'
  }], { defaultChannel: 'cz', silent: false });

  assert.equal(second.added, 0);
  assert.equal(second.updated, 1);
  assert.equal(pushes.length, 1); // No duplicate desktop popup!
  const stored = service.getState().items[0];
  assert.equal(stored.no, 19100);
  assert.equal(stored.displayTitle, '继续建设。');
});

test('news-service: pollVipChannels polls subscribed VIP channels with ETag and skips unsubscribed ones', async t => {
  const calls = [];
  let etagSent = false;
  const service = createNewsService({
    historyStore: { read: () => ({ items: [] }), write: () => {} },
    now: () => Date.parse('2026-11-30T15:00:05.000Z'),
    getSettings: () => ({ newsEnabled: true, newsChannels: ['main', 'cz'] }),
    fetcher: async (url, init = {}) => {
      calls.push({ url, ifNoneMatch: init.headers?.['If-None-Match'] });
      if (!etagSent) {
        etagSent = true;
        return {
          ok: true,
          status: 200,
          headers: createHeaders({ etag: '"vip-cz-1"' }),
          json: async () => ({
            items: [{
              no: 19200,
              time: '2026-11-30T15:00:02.000Z',
              channels: ['cz'],
              source: 'Heyibinance',
              zh: '何一发推',
              url: 'https://eqn.news/monitor/19200',
              source_url: 'https://x.com/heyibinance/status/2127500000000000002'
            }]
          })
        };
      }
      return { ok: false, status: 304, headers: createHeaders({ etag: '"vip-cz-1"' }) };
    }
  });
  t.after(() => service.stop());

  const r1 = await service.pollVipChannels();
  assert.equal(r1.synced, true);
  assert.equal(r1.added, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${REST_BASE}?channel=cz&limit=5`);

  const r2 = await service.pollVipChannels();
  assert.equal(r2.synced, true);
  assert.equal(r2.added, 0);
  assert.equal(calls[1].ifNoneMatch, '"vip-cz-1"');
});
