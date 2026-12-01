import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skinCore = require('../src/shared/skin-core');
const { createSkinService } = require('../src/main/skin-service');

test('skin-core: validates manifests and blocks path traversal and mesh hijack', () => {
  const valid = skinCore.validateSkinManifest({
    id: 'cat_night',
    name: '熬夜黑猫',
    renderer: 'standard-atlas',
    atlas: 'atlas.png',
    bubbleTheme: { stroke: '#1f2937', fill: '#f9fafb', text: '#111827', accent: '#6366f1' }
  });
  assert.equal(valid.id, 'cat_night');
  assert.deepEqual(valid.grid, { cols: 4, rows: 3 });

  assert.throws(() => skinCore.validateSkinManifest({ id: 'evil', name: 'X', renderer: 'mesh-atlas', atlas: 'a.png' }));
  assert.throws(() => skinCore.validateSkinManifest({ id: 'bad', name: 'X', renderer: 'standard-atlas', atlas: '../secret.png' }));

  const cel = skinCore.validateSkinManifest({
    id: 'cel_friend',
    name: '逐帧小友',
    renderer: 'cel-frames',
    atlas: 'atlas.png',
    actions: {
      idle: { sheet: 'actions/idle.webp', frames: 24, cols: 6, rows: 4, fps: 24, mode: 'loop' }
    }
  });
  assert.equal(cel.renderer, 'cel-frames');
  assert.deepEqual(cel.actions.idle, { sheet: 'actions/idle.webp', frames: 24, cols: 6, rows: 4, fps: 24, mode: 'loop' });
  assert.throws(() => skinCore.validateSkinManifest({
    id: 'bad_cel',
    name: 'Bad',
    renderer: 'cel-frames',
    atlas: 'atlas.png',
    actions: { idle: { sheet: '../../etc/passwd.png', frames: 4, fps: 5 } }
  }));

  const rigSkin = skinCore.validateSkinManifest({
    id: 'rig_friend',
    name: '分层小友',
    renderer: 'layered-rig',
    atlas: 'atlas.png',
    rig: {
      idle: {
        rect: [0, 0, 300, 350],
        pad: 28,
        skinColor: '#fde4dc',
        parts: [{ id: 'body', file: 'rig/idle/body.png', pivot: [150, 320], z: 2 }]
      }
    }
  });
  assert.equal(rigSkin.renderer, 'layered-rig');
  assert.equal(rigSkin.rig.idle.skinColor, '#fde4dc');
  assert.equal(rigSkin.rig.idle.parts[0].file, 'rig/idle/body.png');
  assert.throws(() => skinCore.validateSkinManifest({
    id: 'bad_rig',
    name: 'BadRig',
    renderer: 'layered-rig',
    atlas: 'atlas.png',
    rig: {
      idle: { rect: [0, 0, 300, 350], pad: 28, parts: [{ id: 'body', file: '../secret.png', pivot: [0, 0], z: 0 }] }
    }
  }));
});

test('skin-service: loads builtin dafeiyu and securely imports third-party skin folder', () => {
  const tmpUserSkins = fs.mkdtempSync(path.join(os.tmpdir(), 'dafeiyu-skins-'));
  const importSrc = fs.mkdtempSync(path.join(os.tmpdir(), 'dafeiyu-import-'));
  fs.writeFileSync(path.join(importSrc, 'skin.json'), JSON.stringify({
    id: 'shiba_test',
    name: '测试柴犬',
    renderer: 'standard-atlas',
    atlas: 'atlas.png'
  }));
  fs.writeFileSync(path.join(importSrc, 'atlas.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  const svc = createSkinService({
    builtinDir: path.resolve(__dirname, '../assets/skins'),
    userSkinsDir: tmpUserSkins
  });
  const list1 = svc.scan();
  const expectedOrder = ['dafeiyu', 'naiwa', 'cz', 'heyi', 'musk', 'jensen', 'trump'];
  const builtinIds = list1.filter(s => s.builtin).map(s => s.id);
  assert.deepEqual(builtinIds, expectedOrder);
  for (const skin of list1.filter(s => s.builtin)) {
    assert.ok(skin.atlasUrl, `${skin.id} missing atlasUrl`);
    assert.ok(skin.clickSoundUrl, `${skin.id} missing clickSoundUrl`);
    if (skin.id !== 'dafeiyu') {
      assert.equal(skin.renderer, 'standard-atlas');
      assert.ok(Object.keys(skin.phrases || {}).length >= 16, `${skin.id} missing phrases`);
    }
  }

  const imported = svc.importFolder(importSrc);
  assert.equal(imported.id, 'shiba_test');
  assert.ok(svc.resolveAssetRequest('dafeiyu-skin://skin/shiba_test/atlas.png'));
  assert.equal(svc.resolveAssetRequest('dafeiyu-skin://skin/shiba_test/../package.json'), null);

  fs.rmSync(tmpUserSkins, { recursive: true, force: true });
  fs.rmSync(importSrc, { recursive: true, force: true });
});
