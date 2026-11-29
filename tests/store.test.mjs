import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createJsonFileStore, createVaultStore } = require('../src/main/store');

test('store: atomic json read/write and safeStorage encrypted vault roundtrip', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dafeiyu-store-'));

  const jsonStore = createJsonFileStore(path.join(dir, 'settings.json'), { size: 180 });
  assert.equal(jsonStore.read().size, 180);
  jsonStore.write({ size: 220 });
  assert.equal(createJsonFileStore(path.join(dir, 'settings.json'), { size: 180 }).read().size, 220);

  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: str => Buffer.from(str.split('').reverse().join(''), 'utf8'),
    decryptString: buf => buf.toString('utf8').split('').reverse().join('')
  };

  const vault = createVaultStore('binance', { vaultDir: path.join(dir, 'vault'), safeStorage: mockSafeStorage });
  await vault.set('account', { apiKey: 'TEST_KEY_123', secret: 'TEST_SECRET_456' });

  const files = fs.readdirSync(path.join(dir, 'vault', 'binance'));
  assert.equal(files.length, 1);
  const rawDisk = fs.readFileSync(path.join(dir, 'vault', 'binance', files[0]), 'utf8');
  assert.equal(rawDisk.includes('TEST_SECRET_456'), false);

  const loaded = await vault.get('account');
  assert.deepEqual(loaded, { apiKey: 'TEST_KEY_123', secret: 'TEST_SECRET_456' });

  const strictVault = createVaultStore('gmgn', {
    vaultDir: path.join(dir, 'vault'),
    safeStorage: { isEncryptionAvailable: () => false },
    allowPlaintextFallback: false
  });
  await assert.rejects(() => strictVault.set('account', { apiKey: 'x' }), /加密/);

  fs.rmSync(dir, { recursive: true, force: true });
});
