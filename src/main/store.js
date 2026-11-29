/* Atomic JSON persistence and Electron safeStorage encrypted credential vault. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJsonAtomicSync(filePath, data) {
  ensureDir(path.dirname(filePath));
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
  try {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      if (err?.code === 'EPERM' || err?.code === 'EBUSY') {
        fs.writeFileSync(filePath, payload, { encoding: 'utf8', mode: 0o600 });
        return;
      }
      throw err;
    }
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function createJsonFileStore(filePath, defaults = {}, sanitize = v => v) {
  let current = null;
  function read() {
    if (current) return structuredClone(current);
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      current = sanitize(JSON.parse(raw));
    } catch {
      current = sanitize(structuredClone(defaults));
    }
    return structuredClone(current);
  }
  function write(nextData) {
    current = sanitize(structuredClone(nextData));
    writeJsonAtomicSync(filePath, current);
    return structuredClone(current);
  }
  return { read, write };
}

function createVaultStore(namespace, { vaultDir, safeStorage = null, allowPlaintextFallback = false } = {}) {
  const dir = path.join(vaultDir, namespace.replace(/[^a-zA-Z0-9_-]/g, '_'));
  let queue = Promise.resolve();

  function fileForKey(key) {
    const digest = crypto.createHash('sha256').update(String(key)).digest('hex');
    return path.join(dir, `${digest}.vault`);
  }

  function canEncrypt() {
    try {
      return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  function run(task) {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  }

  function get(key) {
    return run(async () => {
      const file = fileForKey(key);
      if (!fs.existsSync(file)) return undefined;
      try {
        const envelope = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (envelope?.enc === 'safeStorage') {
          if (!canEncrypt()) throw new Error('系统安全密钥库当前不可用');
          const plain = safeStorage.decryptString(Buffer.from(envelope.data, 'base64'));
          return JSON.parse(plain);
        }
        if (envelope?.enc === 'plain' && allowPlaintextFallback) {
          return JSON.parse(envelope.data);
        }
        return undefined;
      } catch {
        return undefined;
      }
    });
  }

  function set(key, value) {
    return run(async () => {
      const file = fileForKey(key);
      if (value === undefined || value === null) {
        try { fs.unlinkSync(file); } catch {}
        return;
      }
      ensureDir(dir);
      const json = JSON.stringify(value);
      let envelope;
      if (canEncrypt()) {
        const encrypted = safeStorage.encryptString(json);
        envelope = { v: 1, enc: 'safeStorage', data: Buffer.from(encrypted).toString('base64') };
      } else if (allowPlaintextFallback) {
        envelope = { v: 1, enc: 'plain', data: json };
      } else {
        throw new Error('系统加密存储不可用，已拒绝明文保存凭据');
      }
      writeJsonAtomicSync(file, envelope);
    });
  }

  function encryptionStatus() {
    if (canEncrypt()) {
      return process.platform === 'darwin'
        ? 'macOS 钥匙串 (safeStorage) 加密'
        : process.platform === 'win32'
          ? 'Windows DPAPI (safeStorage) 加密'
          : '系统密钥库 (safeStorage) 加密';
    }
    return allowPlaintextFallback ? '测试模式本地隔离存储' : '系统加密存储不可用';
  }

  return { get, set, encryptionStatus };
}

module.exports = {
  ensureDir,
  writeJsonAtomicSync,
  createJsonFileStore,
  createVaultStore
};
