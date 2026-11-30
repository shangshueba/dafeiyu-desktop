/* Equation News (eqn.news) normalization, deduplication, and alert evaluation. */
(function (root) {
  'use strict';

  const AVAILABLE_CHANNELS = Object.freeze([
    { id: 'main', name: '主频道', description: '全网重要加密与突发快讯' },
    { id: 'binance', name: '币安监控', description: '上币、公告、维护与提币恢复' },
    { id: 'tradfi', name: 'TradFi / 宏观', description: '美股、央行与传统金融动向' },
    { id: 'cz', name: 'CZ & 何一', description: '核心高管动态监控' },
    { id: 'elon', name: '马斯克', description: 'Elon Musk 推文与回复' },
    { id: 'korea', name: '韩国所', description: 'Upbit / Bithumb 等韩所上币动向' },
    { id: 'tier2', name: '二线交易所', description: '主流二线交易所上币与公告' },
    { id: 'tier3', name: '三线交易所', description: '中小交易所公告与上新' }
  ]);

  const CHANNEL_IDS = new Set(AVAILABLE_CHANNELS.map(c => c.id));

  const TREE_HANDLE_CHANNELS = Object.freeze({
    cz_binance: { channel: 'cz', source: 'CZ_Binance' },
    heyibinance: { channel: 'cz', source: 'Heyibinance' },
    elonmusk: { channel: 'elon', source: 'ElonMusk' },
    binance: { channel: 'binance', source: 'Binance' },
    binancewallet: { channel: 'binance', source: 'BinanceWallet' },
    binancechinese: { channel: 'binance', source: 'BinanceChinese' }
  });

  function extractTweetId(url) {
    const match = String(url || '').match(/https?:\/\/(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status\/(\d{10,25})(?:[/?#].*)?$/i);
    return match ? match[1] : '';
  }

  function safeHttpsUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const url = new URL(value.trim());
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function normalizeEqnUrl(value, channels = [], no = null) {
    const direct = safeHttpsUrl(value);
    if (direct) return direct;
    if (typeof value === 'string' && value.startsWith('/')) {
      return safeHttpsUrl('https://eqn.news' + value);
    }
    if (Number.isSafeInteger(no) && no > 0) {
      const channel = channels.includes('tradfi') ? 'tradfi' : channels.includes('main') ? 'main' : 'monitor';
      return `https://eqn.news/${channel}/${no}`;
    }
    return 'https://eqn.news/';
  }

  function extractAiSummary(ai) {
    if (!ai || typeof ai !== 'object') return '';
    const points = ai.summary?.points;
    if (Array.isArray(points) && points.length) {
      const texts = points
        .map(p => (p && typeof p === 'object' ? (p.zh || p.en || '') : typeof p === 'string' ? p : ''))
        .map(s => String(s).trim())
        .filter(Boolean)
        .slice(0, 3);
      if (texts.length) return texts.join('；');
    }
    const paragraphs = ai.overview?.zh?.paragraphs || ai.overview?.en?.paragraphs;
    if (Array.isArray(paragraphs) && paragraphs.length) {
      const first = String(paragraphs[0]?.text || '').trim();
      if (first) return first.slice(0, 260);
    }
    return '';
  }

  function parseTimestampMs(raw) {
    if (typeof raw?.timestampMs === 'number' && Number.isFinite(raw.timestampMs)) {
      return Math.round(raw.timestampMs);
    }
    if (typeof raw?.timestamp === 'number' && Number.isFinite(raw.timestamp)) {
      return raw.timestamp > 1e12 ? Math.round(raw.timestamp) : Math.round(raw.timestamp * 1000);
    }
    if (typeof raw?.time === 'string') {
      const parsed = Date.parse(raw.time);
      if (Number.isFinite(parsed)) return parsed;
    }
    return Date.now();
  }

  function extractNoFromUrl(url) {
    const s = String(url || '');
    if (/\/status\/\d+/.test(s)) return null;
    const match = s.match(/\/(\d{2,12})(?:[?#].*)?$/);
    return match ? Number(match[1]) : null;
  }

  function normalizeNewsItem(raw, { defaultChannel = 'main' } = {}) {
    if (!raw || typeof raw !== 'object') return null;

    const channels = Array.isArray(raw.channels) && raw.channels.length
      ? [...new Set(raw.channels.map(c => String(c || '').trim().toLowerCase()).filter(Boolean))]
      : [defaultChannel];

    const no = Number.isSafeInteger(raw.no) && raw.no > 0
      ? raw.no
      : extractNoFromUrl(raw.url);

    const source = String(raw.source || raw.source_name || '方程式新闻').trim().slice(0, 80);
    const titleZh = String(raw.zh || raw.titleZh || '').trim();
    const titleEn = String(raw.en || raw.titleEn || '').trim();
    const legacyTitle = String(raw.news_title || '').trim();
    const displayTitle = titleZh || legacyTitle || titleEn || String(raw.displayTitle || '').trim();
    if (!displayTitle) return null;

    const coins = [...new Set(
      (Array.isArray(raw.coins) ? raw.coins : Array.isArray(raw.coins_included) ? raw.coins_included : [])
        .map(c => String(c || '').trim().toUpperCase())
        .filter(c => /^[A-Z0-9._-]{1,20}$/.test(c))
    )].slice(0, 12);

    const timestampMs = parseTimestampMs(raw);
    const url = normalizeEqnUrl(raw.url, channels, no);
    const sourceUrl = safeHttpsUrl(raw.source_url || raw.sourceUrl || '');
    const tweetId = String(raw.tweetId || extractTweetId(sourceUrl) || extractTweetId(url) || '').trim();
    const aiSummary = typeof raw.aiSummary === 'string' && raw.aiSummary.trim()
      ? raw.aiSummary.trim()
      : extractAiSummary(raw.ai);

    const id = no
      ? `eqn:${no}`
      : typeof raw.id === 'string' && raw.id.startsWith('tweet:')
        ? raw.id
        : tweetId
          ? `tweet:${tweetId}`
          : `eqn:ws:${timestampMs}:${source.toLowerCase()}:${displayTitle.slice(0, 48)}`;

    return {
      id,
      no: no || null,
      tweetId,
      timestampMs,
      channels,
      source,
      titleZh: titleZh || (legacyTitle && /[\u4e00-\u9fa5]/.test(legacyTitle) ? legacyTitle : ''),
      titleEn: titleEn || (legacyTitle && !/[\u4e00-\u9fa5]/.test(legacyTitle) ? legacyTitle : ''),
      displayTitle,
      coins,
      url,
      sourceUrl,
      aiSummary,
      read: Boolean(raw.read)
    };
  }

  function normalizeTreeNewsItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (String(raw.source || '').trim().toLowerCase() !== 'twitter') return null;
    const rawUrl = String(raw.url || raw.link || '').trim();
    const match = rawUrl.match(/^https?:\/\/(?:x|twitter)\.com\/([A-Za-z0-9_]+)\/status\/(\d{10,25})(?:[/?#].*)?$/i);
    if (!match) return null;
    const handle = match[1];
    const tweetId = match[2];
    const mapped = TREE_HANDLE_CHANNELS[handle.toLowerCase()];
    if (!mapped) return null;

    const canonicalUrl = `https://x.com/${handle}/status/${tweetId}`;
    const rawTitle = String(raw.title || '').trim();
    const stripped = rawTitle.replace(/^[^:\n]{1,80}\(@[A-Za-z0-9_]+\):\s*/, '').trim();
    const body = stripped || rawTitle;
    if (!body) return null;

    let suffix = '';
    if (raw.info?.isReply) suffix = ' [reply]';
    else if (raw.info?.isQuote) suffix = ' [quote]';
    else if (raw.info?.isRetweet) suffix = ' [retweet]';
    const source = `${mapped.source}${suffix}`;

    const coins = Array.isArray(raw.suggestions)
      ? raw.suggestions.map(s => s?.coin).filter(Boolean)
      : [];
    const timestampMs = typeof raw.time === 'number' && Number.isFinite(raw.time)
      ? Math.round(raw.time)
      : parseTimestampMs(raw);

    return normalizeNewsItem({
      id: `tweet:${tweetId}`,
      tweetId,
      timestamp: timestampMs,
      channels: [mapped.channel],
      source,
      en: body,
      coins,
      url: canonicalUrl,
      source_url: canonicalUrl
    }, { defaultChannel: mapped.channel });
  }

  function mergeNewsItem(existing, incoming) {
    if (!existing) return incoming;
    if (!incoming) return existing;
    const channels = [...new Set([...(existing.channels || []), ...(incoming.channels || [])])];
    const coins = [...new Set([...(existing.coins || []), ...(incoming.coins || [])])].slice(0, 12);
    const titleZh = incoming.titleZh || existing.titleZh;
    const titleEn = incoming.titleEn || existing.titleEn;
    const isEqnPermalink = u => typeof u === 'string' && u.startsWith('https://eqn.news/') && u !== 'https://eqn.news/';
    const url = isEqnPermalink(incoming.url)
      ? incoming.url
      : isEqnPermalink(existing.url)
        ? existing.url
        : (incoming.url && incoming.url !== 'https://eqn.news/' ? incoming.url : existing.url);
    const timestampMs = existing.timestampMs > 0 && incoming.timestampMs > 0
      ? Math.min(existing.timestampMs, incoming.timestampMs)
      : (existing.timestampMs || incoming.timestampMs);
    return {
      ...existing,
      no: existing.no || incoming.no,
      tweetId: existing.tweetId || incoming.tweetId || '',
      timestampMs,
      channels,
      source: incoming.source || existing.source,
      titleZh,
      titleEn,
      displayTitle: titleZh || incoming.displayTitle || existing.displayTitle || titleEn,
      coins,
      url,
      sourceUrl: incoming.sourceUrl || existing.sourceUrl,
      aiSummary: incoming.aiSummary || existing.aiSummary,
      read: Boolean(existing.read || incoming.read)
    };
  }

  function findSameItemIndex(items, candidate) {
    if (!candidate) return -1;
    if (candidate.tweetId) {
      const byTweet = items.findIndex(item => item.tweetId && item.tweetId === candidate.tweetId);
      if (byTweet !== -1) return byTweet;
    }
    if (candidate.no) {
      const byNo = items.findIndex(item => item.no === candidate.no || item.id === candidate.id);
      if (byNo !== -1) return byNo;
    }
    const byId = items.findIndex(item => item.id === candidate.id);
    if (byId !== -1) return byId;
    // Match a WS item (which may lack `no` if its URL differs) with a REST item from the same source & second.
    return items.findIndex(item => {
      if (Math.abs(item.timestampMs - candidate.timestampMs) > 15000) return false;
      if (item.url && candidate.url && item.url === candidate.url && item.url !== 'https://eqn.news/') return true;
      const sameTitle = item.displayTitle === candidate.displayTitle ||
        (item.titleEn && candidate.titleEn && item.titleEn === candidate.titleEn);
      return sameTitle;
    });
  }

  function evaluateNewsItem(item, settings = {}) {
    if (!item) return { deliver: false, reason: 'invalid', matchedKeywords: [] };
    const subscribed = Array.isArray(settings.newsChannels) && settings.newsChannels.length
      ? settings.newsChannels
      : ['main', 'binance'];
    const hasChannel = (item.channels || ['main']).some(ch => subscribed.includes(ch));
    if (!hasChannel) {
      return { deliver: false, reason: 'channel', matchedKeywords: [] };
    }

    const haystack = [
      item.displayTitle,
      item.titleZh,
      item.titleEn,
      item.source,
      item.aiSummary,
      ...(item.coins || [])
    ].join(' ').toLowerCase();

    const blocked = (Array.isArray(settings.newsBlockKeywords) ? settings.newsBlockKeywords : [])
      .map(k => String(k || '').trim().toLowerCase())
      .filter(Boolean);
    if (blocked.some(kw => haystack.includes(kw))) {
      return { deliver: false, reason: 'blocked', matchedKeywords: [] };
    }

    const highlights = (Array.isArray(settings.newsHighlightKeywords) ? settings.newsHighlightKeywords : [])
      .map(k => String(k || '').trim())
      .filter(Boolean);
    const matchedKeywords = [];
    for (const kw of highlights) {
      const needle = kw.toLowerCase();
      if (
        (item.coins || []).some(c => c.toLowerCase() === needle) ||
        haystack.includes(needle)
      ) {
        matchedKeywords.push(kw);
      }
    }

    return {
      deliver: true,
      priority: matchedKeywords.length > 0 ? 'urgent' : 'normal',
      matchedKeywords
    };
  }

  function preferredNewsUrl(item, openTarget = 'eqn') {
    if (!item) return 'https://eqn.news/';
    if (openTarget === 'source' && item.sourceUrl) return item.sourceUrl;
    return item.url || item.sourceUrl || 'https://eqn.news/';
  }

  function detectTweetAvatar(item) {
    if (!item || typeof item !== 'object') return '';
    const urls = `${item.sourceUrl || ''} ${item.url || ''}`;
    if (/(?:x|twitter)\.com\/cz_binance(?:[/?#]|$)/i.test(urls)) return 'cz';
    if (/(?:x|twitter)\.com\/heyibinance(?:[/?#]|$)/i.test(urls)) return 'heyi';
    if (/(?:x|twitter)\.com\/elonmusk(?:[/?#]|$)/i.test(urls)) return 'elon';

    const source = String(item.source || '').trim();
    if (/cz_binance|^cz(?:\b|[\s_\[])/i.test(source)) return 'cz';
    if (/heyibinance|\bhe\s*yi\b|\byi\s*he\b|何一/i.test(source)) return 'heyi';
    if (/elon\s*musk|elonmusk|马斯克/i.test(source)) return 'elon';

    const channels = Array.isArray(item.channels) ? item.channels : [];
    if (channels.includes('elon')) return 'elon';
    if (channels.includes('cz')) {
      const body = `${item.titleEn || ''} ${item.displayTitle || ''}`;
      if (/@heyibinance/i.test(body)) return 'heyi';
      if (/@cz_binance/i.test(body)) return 'cz';
    }
    return '';
  }

  const api = {
    AVAILABLE_CHANNELS,
    CHANNEL_IDS,
    TREE_HANDLE_CHANNELS,
    extractTweetId,
    detectTweetAvatar,
    safeHttpsUrl,
    normalizeNewsItem,
    normalizeTreeNewsItem,
    mergeNewsItem,
    findSameItemIndex,
    evaluateNewsItem,
    preferredNewsUrl
  };

  root.DafeiyuNews = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
