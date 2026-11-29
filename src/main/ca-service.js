/* On-demand Contract Address (CA) lookup via DexScreener public API. */
const caCore = require('../shared/ca-core');

const DEXSCREENER_TOKEN_URL = 'https://api.dexscreener.com/latest/dex/tokens/';
const MAX_HISTORY = 20;

function createCaService({ fetcher = (...args) => fetch(...args), readClipboardText = () => '' } = {}) {
  const history = [];

  function pushHistory(snapshot) {
    const existingIdx = history.findIndex(item => item.address.toLowerCase() === snapshot.address.toLowerCase());
    if (existingIdx !== -1) history.splice(existingIdx, 1);
    history.unshift(snapshot);
    if (history.length > MAX_HISTORY) history.pop();
  }

  async function fetchDexTokenSnapshot(extracted, { requireBaseMatch = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const url = `${DEXSCREENER_TOKEN_URL}${encodeURIComponent(extracted.address)}`;
      const response = await fetcher(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal
      });
      if (response.status === 429) throw new Error('DexScreener 请求限频，请稍后再试');
      if (!response.ok) throw new Error(`行情接口暂时不可用 (HTTP ${response.status})`);

      const text = await response.text();
      if (text.length > 1024 * 1024) throw new Error('行情返回数据过大');
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('行情数据格式异常'); }

      const best = caCore.selectBestPair(data?.pairs, extracted.address);
      if (!best) {
        if (requireBaseMatch) return null;
        throw new Error('暂未收录该合约的链上流动性池，可能是尚未开盘或地址有误');
      }
      if (requireBaseMatch && !caCore.sameAddress(best?.baseToken?.address, extracted.address)) {
        return null;
      }

      const snapshot = caCore.formatCaSnapshot(best, extracted.address);
      if (!snapshot) {
        if (requireBaseMatch) return null;
        throw new Error('无法解析代币行情快照');
      }

      pushHistory(snapshot);
      return snapshot;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('查询合约超时，请检查网络后重试');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function lookupInput(rawInput) {
    const extracted = caCore.extractContractAddress(rawInput);
    if (!extracted) {
      throw new Error('未识别到有效的 EVM (0x...) 或 Solana 合约地址');
    }
    return fetchDexTokenSnapshot(extracted, { requireBaseMatch: false });
  }

  async function lookupAutoClipboardText(rawText) {
    const extracted = caCore.extractAutoClipboardCa(rawText);
    if (!extracted) return null;
    try {
      return await fetchDexTokenSnapshot(extracted, { requireBaseMatch: true });
    } catch {
      return null;
    }
  }

  async function lookupClipboard() {
    const text = String(readClipboardText() || '').trim();
    if (!text) throw new Error('剪贴板为空，请先复制代币合约地址或 GMGN/DexScreener 链接');
    return lookupInput(text);
  }

  function getHistory() {
    return history.slice();
  }

  return {
    lookupInput,
    lookupAutoClipboardText,
    lookupClipboard,
    getHistory
  };
}

module.exports = {
  createCaService
};
