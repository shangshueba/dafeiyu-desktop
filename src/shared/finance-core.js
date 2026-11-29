(function (root) {
  'use strict';
  const CHAINS = {
    bsc: ['BSC', 'BNB'], sol: ['Solana', 'SOL'], eth: ['Ethereum', 'ETH'], base: ['Base', 'ETH'],
    arbitrum: ['Arbitrum', 'ETH'], hyperevm: ['HyperEVM', 'HYPE'], robinhood: ['Robinhood', 'ETH'],
    arc: ['Arc', 'USDC'], stable: ['Stable', 'USDT']
  };
  const ADDRESS = /^0x[\da-fA-F]{40}$/, SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const native = chain => chain === 'sol' ? 'So11111111111111111111111111111111111111112' : '0x' + '0'.repeat(40);
  const validChain = chain => typeof chain === 'string' && /^[a-z][a-z0-9_-]{1,23}$/.test(chain);
  const validAddress = (chain, address) => {
    if (typeof address !== 'string' || !(chain === 'sol' ? SOL : ADDRESS).test(address)) return false;
    if (chain !== 'sol') return true;
    const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let value = 0n; for (const char of address) value = value * 58n + BigInt(alphabet.indexOf(char));
    let bytes = 0; while (value) { bytes++; value >>= 8n; }
    return bytes + (address.match(/^1*/)?.[0].length || 0) === 32;
  };
  const canonical = (chain, address) => chain === 'sol' ? address : address.toLowerCase();
  function manualWallets(input, defaultChain = 'bsc') {
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.hasOwn(CHAINS, defaultChain)) throw new Error('请选择支持的默认网络');
    const chains = {};
    for (const [chain, raw] of Object.entries(input)) {
      if (!Object.hasOwn(CHAINS, chain)) throw new Error('钱包网络暂不支持');
      if (typeof raw !== 'string' && !Array.isArray(raw)) throw new Error('请填写完整钱包地址');
      if ((typeof raw === 'string' && raw.length > 12000) || (Array.isArray(raw) && raw.length > 200)) throw new Error('钱包地址过多');
      const values = typeof raw === 'string' ? raw.split(/[\s,，;；]+/).filter(Boolean) : raw;
      if (values.some(value => !validAddress(chain, value))) throw new Error(`${CHAINS[chain][0]} 地址格式错误，请每行填写一个完整公开地址`);
      const addresses = [...new Set(values.map(value => canonical(chain, value)))].sort();
      if (addresses.length > 20) throw new Error(`${CHAINS[chain][0]} 每条链最多填写 20 个钱包`);
      if (addresses.length) chains[chain] = { addresses, archived: 0 };
    }
    if (!Object.keys(chains).length) throw new Error('请至少填写一个钱包地址');
    if (!chains[defaultChain]) throw new Error('默认网络还没有填写钱包地址');
    return { chains, defaultChain, identity: JSON.stringify([defaultChain, chains]) };
  }
  function decimal(value) { return (typeof value === 'string' || typeof value === 'number') && /^-?\d+(?:\.\d{1,80})?$/.test(String(value)) ? String(value) : null; }
  function sum(values) {
    if (!values.length || values.some(value => decimal(value) === null)) return null;
    values = values.map(String);
    const scale = Math.max(...values.map(value => (value.split('.')[1] || '').length));
    const total = values.reduce((n, value) => {
      const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
      return n + (value.startsWith('-') ? -1n : 1n) * BigInt(whole + fraction.padEnd(scale, '0'));
    }, 0n);
    const digits = (total < 0n ? -total : total).toString().padStart(scale + 1, '0');
    return (total < 0n ? '-' : '') + (scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits);
  }
  function profits(data, chain, addresses) {
    if (!Array.isArray(data?.list) || data.list.length !== addresses.length) return null;
    const found = new Map();
    for (const row of data.list) {
      if (!validAddress(chain, row?.wallet_address)) return null;
      const address = canonical(chain, row.wallet_address);
      if (!addresses.includes(address) || found.has(address) || decimal(row.realized_profit) === null) return null;
      found.set(address, row.realized_profit);
    }
    return found.size === addresses.length ? sum([...found.values()]) : null;
  }
  function balance(data, chain, address) {
    const rows = data?.balances;
    if (!Array.isArray(rows)) return null;
    const matches = rows.filter(row => validAddress(chain, row?.wallet_address) && canonical(chain, row.wallet_address) === address &&
      validAddress(chain, row.token_address) && canonical(chain, row.token_address) === canonical(chain, native(chain)));
    if (matches.length !== 1 || decimal(matches[0].balance) === null || Number(matches[0].balance) < 0) return null;
    return String(matches[0].balance);
  }
  function format(value, places = 2, signed = false) {
    if (decimal(value) === null) return null;
    const negative = String(value).startsWith('-'), [whole, fraction = ''] = String(value).replace(/^-/, '').split('.');
    let units = BigInt(whole + fraction.padEnd(places + 1, '0').slice(0, places));
    if (Number(fraction.padEnd(places + 1, '0')[places]) >= 5) units++;
    const digits = units.toString().padStart(places + 1, '0');
    let text = places ? digits.slice(0, -places) + '.' + digits.slice(-places) : digits;
    if (!signed) text = text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    return (units === 0n ? '' : negative ? '-' : signed ? '+' : '') + (signed ? '$' : '') + text;
  }
  function abortable(promise, signal) {
    return new Promise((resolve, reject) => {
      const abort = () => { cleanup(); reject(new DOMException('Request aborted', 'AbortError')); };
      const cleanup = () => signal.removeEventListener('abort', abort);
      Promise.resolve(promise).then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
      if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    });
  }
  function memoryStore() {
    const data = new Map();
    return {
      async get(key) { return data.has(key) ? structuredClone(data.get(key)) : undefined; },
      async set(key, value) { if (value === undefined) data.delete(key); else data.set(key, structuredClone(value)); }
    };
  }
  const api = { CHAINS, native, validChain, validAddress, manualWallets, decimal, sum, profits, balance, format, abortable, memoryStore };
  root.DafeiyuFinance = api;
  root.TrenchFinance = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
