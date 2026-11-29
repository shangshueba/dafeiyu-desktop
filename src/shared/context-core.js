/* Foreground app / browser URL / title classification for desktop click routing. */
(function (root) {
  'use strict';

  const CHAINS = {
    bsc: 'BSC',
    sol: 'Solana',
    eth: 'Ethereum',
    base: 'Base',
    arbitrum: 'Arbitrum',
    hyperevm: 'HyperEVM',
    robinhood: 'Robinhood',
    arc: 'Arc',
    stable: 'Stable'
  };

  function canonicalChain(raw) {
    const value = String(raw || '').trim().toLowerCase();
    const mapped = ({ solana: 'sol', ethereum: 'eth', arb: 'arbitrum', 'arbitrum-one': 'arbitrum' })[value] || value;
    return Object.hasOwn(CHAINS, mapped) ? mapped : '';
  }

  function extractGmgnChain(parsedUrl) {
    try {
      const query = canonicalChain(parsedUrl.searchParams.get('chain'));
      if (query) return query;
      const parts = parsedUrl.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && /^(token|address|trade|pair)$/i.test(parts[1])) {
        const pathChain = canonicalChain(parts[0]);
        if (pathChain) return pathChain;
      }
      if (parts.length >= 1) {
        const first = canonicalChain(parts[0]);
        if (first) return first;
      }
    } catch {}
    return '';
  }

  function parseCandidateUrl(raw) {
    const text = String(raw || '').trim();
    if (!text || text.length > 2048 || /\s/.test(text)) return null;
    const withProtocol = /^https?:\/\//i.test(text)
      ? text
      : /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(text)
        ? `https://${text}`
        : '';
    if (!withProtocol) return null;
    try {
      const parsed = new URL(withProtocol);
      if (!['http:', 'https:'].includes(parsed.protocol)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function isBinanceHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return host === 'binance.com' || host.endsWith('.binance.com');
  }

  function isGmgnHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return host === 'gmgn.ai' || host.endsWith('.gmgn.ai');
  }

  function isBinanceDesktopApp({ appName = '', bundleId = '', processName = '' } = {}) {
    const bundle = String(bundleId || '').trim().toLowerCase();
    if (bundle === 'com.binance.binance-desktop' || bundle === 'com.binance.desktop' || bundle.startsWith('com.binance.')) {
      return true;
    }
    const name = String(appName || '').trim().toLowerCase();
    const proc = String(processName || '').trim().toLowerCase().replace(/\.exe$/, '');
    return name === 'binance' || name === '币安' || proc === 'binance';
  }

  function classifyTitleFallback(title) {
    const text = String(title || '').trim();
    if (!text) return null;
    if (/\bgmgn(?:\.ai)?\b/i.test(text)) {
      let chain = '';
      if (/\b(?:sol|solana)\b/i.test(text)) chain = 'sol';
      else if (/\b(?:bsc|bnb)\b/i.test(text)) chain = 'bsc';
      else if (/\b(?:eth|ethereum)\b/i.test(text)) chain = 'eth';
      else if (/\bbase\b/i.test(text)) chain = 'base';
      return { kind: 'gmgn', chain, source: 'title', degraded: true };
    }
    if (/\bbinance(?:\.com)?\b|币安/i.test(text) && !/fakebinance|phish/i.test(text)) {
      return { kind: 'binance', chain: '', source: 'title', degraded: true };
    }
    return null;
  }

  function classifyContext(input = {}) {
    const appName = String(input.appName || '');
    const bundleId = String(input.bundleId || '');
    const processName = String(input.processName || '');
    const title = String(input.title || '');
    const permissionError = input.permissionError ? String(input.permissionError) : '';

    if (isBinanceDesktopApp({ appName, bundleId, processName })) {
      return {
        kind: 'binance',
        chain: '',
        source: 'app',
        appName: appName || processName || 'Binance',
        url: '',
        title,
        degraded: false,
        permissionError
      };
    }

    const parsed = parseCandidateUrl(input.url);
    if (parsed) {
      const host = parsed.hostname.toLowerCase();
      if (isGmgnHost(host)) {
        return {
          kind: 'gmgn',
          chain: extractGmgnChain(parsed),
          source: 'url',
          host,
          appName,
          url: parsed.href,
          title,
          degraded: false,
          permissionError
        };
      }
      if (isBinanceHost(host)) {
        return {
          kind: 'binance',
          chain: '',
          source: 'url',
          host,
          appName,
          url: parsed.href,
          title,
          degraded: false,
          permissionError
        };
      }
      return {
        kind: 'other',
        chain: '',
        source: 'url',
        host,
        appName,
        url: parsed.href,
        title,
        degraded: false,
        permissionError
      };
    }

    const fromTitle = classifyTitleFallback(title);
    if (fromTitle) {
      return {
        ...fromTitle,
        appName,
        url: '',
        title,
        permissionError
      };
    }

    return {
      kind: 'other',
      chain: '',
      source: title ? 'title' : 'none',
      appName,
      url: '',
      title,
      degraded: Boolean(permissionError),
      permissionError
    };
  }

  const api = {
    CHAINS,
    canonicalChain,
    extractGmgnChain,
    parseCandidateUrl,
    isBinanceHost,
    isGmgnHost,
    isBinanceDesktopApp,
    classifyContext
  };

  root.DafeiyuContext = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
