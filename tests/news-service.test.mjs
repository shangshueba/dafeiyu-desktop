import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  FAST_FEED_URL,
  createNewsService
} = require('../src/main/news-service');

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
