/* Public GitHub Release check for desktop builds. No credentials or remote code execution. */
(function (root) {
  'use strict';

  const REPOSITORY = 'fh199601-oss/dafeiyu-desktop';
  const BASE = 'https://github.com/' + REPOSITORY;
  const RELEASES = BASE + '/releases/latest';
  const API = 'https://api.github.com/repos/' + REPOSITORY + '/releases/latest';
  const CACHE_MS = 5 * 60 * 1000;
  const KEY = 'dafeiyu-desktop-release-check-v1';

  function versionParts(value) {
    if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){1,3}$/.test(value)) return null;
    const parts = value.split('.').map(Number);
    return parts.every(n => n <= 65535) && parts.some(Boolean) ? [...parts, ...Array(4 - parts.length).fill(0)] : null;
  }

  function compare(a, b) {
    const left = versionParts(a);
    const right = versionParts(b);
    if (!left || !right) throw new Error('版本号格式无效');
    for (let i = 0; i < 4; i++) {
      if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
    }
    return 0;
  }

  function release(data) {
    const tag = data?.tag_name;
    const version = typeof tag === 'string' ? tag.replace(/^v/, '') : '';
    if (!versionParts(version) || data.draft !== false || data.prerelease !== false || data.html_url !== BASE + '/releases/tag/' + tag) {
      throw new Error('发布信息不完整，请到发布页查看');
    }
    const items = Array.isArray(data.assets) ? data.assets : [];
    const pick = predicate => {
      const item = items.find(a => a && a.state === 'uploaded' && typeof a.name === 'string' && predicate(a.name));
      if (!item) return null;
      const expected = BASE + '/releases/download/' + tag + '/' + encodeURIComponent(item.name);
      return item.browser_download_url === expected ? { name: item.name, url: expected } : null;
    };
    const assets = {};
    const macArm64 = pick(name => /-mac-arm64\.dmg$/i.test(name)) || pick(name => /-mac-arm64\.zip$/i.test(name));
    const macX64 = pick(name => /-mac-x64\.dmg$/i.test(name)) || pick(name => /-mac-x64\.zip$/i.test(name));
    const mac = macArm64
      || macX64
      || pick(name => /\.dmg$/i.test(name))
      || pick(name => /mac(?:OS)?(?:-[a-z0-9]+)?\.zip$/i.test(name));
    const win = pick(name => /win-setup\.exe$/i.test(name)) || pick(name => /\.exe$/i.test(name));
    const winPortable = pick(name => /win-portable\.exe$/i.test(name));
    const universalZip = pick(name => /\.zip$/i.test(name) && !/(?:macOS|-mac-)/i.test(name));
    if (macArm64) assets.macArm64 = macArm64;
    if (macX64) assets.macX64 = macX64;
    if (mac) assets.mac = mac;
    if (win) assets.win = win;
    if (winPortable) assets.winPortable = winPortable;
    if (universalZip) assets.universal = universalZip;
    return { version, url: data.html_url, assets };
  }

  function create({ currentVersion, store, fetcher = (...args) => fetch(...args), now = Date.now, timeoutMs = 8000 } = {}) {
    let flight;
    const result = (data, checkedAt, cached) => {
      const parsed = release(data);
      return { ...parsed, currentVersion, available: compare(parsed.version, currentVersion) > 0, checkedAt, cached };
    };

    async function perform() {
      const saved = await store?.get?.(KEY).catch(() => null);
      const time = now();
      if (saved?.repository === REPOSITORY && saved.checkedAt <= time && saved.nextCheckAt > time && saved.nextCheckAt <= time + 60 * 60 * 1000) {
        if (saved.error) throw new Error(saved.error);
        try { return result(saved.payload, saved.checkedAt, true); } catch {}
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let retryMs = 60000;
      try {
        const response = await fetcher(API, {
          headers: { Accept: 'application/vnd.github+json' },
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal
        });
        if (response.status === 403 || response.status === 429) {
          const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000 - now();
          const retry = Number(response.headers.get('retry-after')) * 1000;
          retryMs = Math.min(60 * 60 * 1000, Math.max(60000, reset || 0, retry || 0));
          throw new Error('GitHub 暂时限频，请稍后重试，也可直接查看发布页');
        }
        if (response.status === 404) throw new Error('暂未找到正式版本，请到发布页查看');
        if (!response.ok) throw new Error('GitHub 暂时不可用，请稍后重试');
        if (Number(response.headers.get('content-length')) > 512 * 1024) throw new Error('发布信息过大，请到发布页查看');
        const text = await response.text();
        if (text.length > 512 * 1024) throw new Error('发布信息过大，请到发布页查看');
        let data;
        try { data = JSON.parse(text); } catch { throw new Error('发布信息不可读取，请到发布页查看'); }
        const parsed = release(data);
        const uniqueAssets = [...new Map(Object.values(parsed.assets).map(a => [a.name, a])).values()];
        const payload = {
          tag_name: data.tag_name,
          html_url: parsed.url,
          draft: false,
          prerelease: false,
          assets: uniqueAssets.map(a => ({ name: a.name, browser_download_url: a.url, state: 'uploaded' }))
        };
        const checkedAt = now();
        await store?.set?.(KEY, { repository: REPOSITORY, checkedAt, nextCheckAt: checkedAt + CACHE_MS, payload }).catch(() => {});
        return result(payload, checkedAt, false);
      } catch (error) {
        const message = controller.signal.aborted
          ? '连接 GitHub 超时，请稍后重试或查看发布页'
          : /^(GitHub|暂未|发布信息)/.test(error.message)
            ? error.message
            : '无法连接 GitHub，请检查网络或查看发布页';
        await store?.set?.(KEY, { repository: REPOSITORY, checkedAt: now(), nextCheckAt: now() + retryMs, error: message }).catch(() => {});
        throw new Error(message);
      } finally {
        clearTimeout(timer);
      }
    }

    function check() {
      if (!flight) flight = perform().finally(() => { flight = null; });
      return flight;
    }

    return { check };
  }

  const api = { REPOSITORY, RELEASES, API, KEY, CACHE_MS, compare, release, create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.DafeiyuUpdates = api;
})(typeof globalThis === 'object' ? globalThis : this);
