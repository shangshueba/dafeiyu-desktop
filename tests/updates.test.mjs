import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const updates = require('../src/shared/updates');

function makeRelease(tag, names, overrides = {}) {
  const base = 'https://github.com/fh199601-oss/dafeiyu-desktop';
  return {
    tag_name: tag,
    html_url: `${base}/releases/tag/${tag}`,
    draft: false,
    prerelease: false,
    assets: names.map(name => ({
      name,
      state: 'uploaded',
      browser_download_url: `${base}/releases/download/${tag}/${encodeURIComponent(name)}`
    })),
    ...overrides
  };
}

test('updates: points to open-source desktop repository and resolves Win/Mac assets', () => {
  assert.equal(updates.REPOSITORY, 'fh199601-oss/dafeiyu-desktop');

  const parsed = updates.release(makeRelease('v1.0.0', [
    'dafeiyu-1.0.0-mac-arm64.dmg',
    'dafeiyu-1.0.0-mac-arm64.zip',
    'dafeiyu-1.0.0-mac-x64.dmg',
    'dafeiyu-1.0.0-mac-x64.zip',
    'dafeiyu-1.0.0-win-setup.exe',
    'dafeiyu-1.0.0-win-portable.exe',
    'SHA256SUMS.txt'
  ]));

  assert.equal(parsed.version, '1.0.0');
  assert.equal(parsed.assets.macArm64?.name, 'dafeiyu-1.0.0-mac-arm64.dmg');
  assert.equal(parsed.assets.macX64?.name, 'dafeiyu-1.0.0-mac-x64.dmg');
  assert.equal(parsed.assets.mac?.name, 'dafeiyu-1.0.0-mac-arm64.dmg');
  assert.equal(parsed.assets.win?.name, 'dafeiyu-1.0.0-win-setup.exe');
  assert.equal(parsed.assets.winPortable?.name, 'dafeiyu-1.0.0-win-portable.exe');
  assert.equal(parsed.assets.universal, undefined);
});

test('updates: falls back to macOS zip when dmg is absent and rejects drafts or untrusted urls', () => {
  const zipOnly = updates.release(makeRelease('v1.1.0', [
    'dafeiyu-1.1.0-mac-arm64.zip',
    'dafeiyu-1.1.0-mac-x64.zip',
    'dafeiyu-1.1.0-win-portable.exe'
  ]));
  assert.equal(zipOnly.assets.macArm64?.name, 'dafeiyu-1.1.0-mac-arm64.zip');
  assert.equal(zipOnly.assets.macX64?.name, 'dafeiyu-1.1.0-mac-x64.zip');
  assert.equal(zipOnly.assets.win?.name, 'dafeiyu-1.1.0-win-portable.exe');

  assert.throws(() => updates.release(makeRelease('v1.0.0', [], { draft: true })));
  assert.throws(() => updates.release(makeRelease('v1.0.0', [], { prerelease: true })));
  assert.throws(() => updates.release(makeRelease('v1.0.0', [], {
    html_url: 'https://evil.example.com/fh199601-oss/dafeiyu-desktop/releases/tag/v1.0.0'
  })));
});
