import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const electronBin = path.join(rootDir, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');
const shotsDir = path.join(rootDir, 'test-results', 'smoke');

test('electron smoke: boots pet + home windows, renders WebGL rig & all 6 tabs without console errors', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dafeiyu-smoke-'));
  fs.mkdirSync(shotsDir, { recursive: true });

  const childEnv = {
    ...process.env,
    DAFEIYU_SMOKE: '1',
    DAFEIYU_SMOKE_RUN: '1',
    DAFEIYU_USER_DATA: userData,
    DAFEIYU_SMOKE_SHOTS: shotsDir
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const result = await new Promise((resolve, reject) => {
    const child = spawn(electronBin, ['.'], {
      cwd: rootDir,
      env: childEnv
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Electron smoke timed out.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, 35000);

    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });

  fs.rmSync(userData, { recursive: true, force: true });

  assert.equal(result.code, 0, `Electron exited with ${result.code}\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`);
  assert.ok(result.stdout.includes('DAFEIYU_SMOKE_PASS'), `Missing DAFEIYU_SMOKE_PASS:\n${result.stdout}`);

  for (const shot of [
    'pet-run.png',
    'pet-jump.png',
    'pet-drag-right.png',
    'pet-drag-left.png',
    'rig-motion-qa-1.png',
    'rig-motion-qa-2.png',
    'pet-news.png',
    'pet-ca.png',
    'tray-popover.png',
    'home-room.png',
    'home-room-en.png',
    'home-news.png',
    'home-alerts.png',
    'home-finance.png',
    'home-skins.png',
    'home-settings.png',
    'home-settings-en.png'
  ]) {
    const full = path.join(shotsDir, shot);
    assert.ok(fs.existsSync(full) && fs.statSync(full).size > 2000, `Missing or empty screenshot: ${shot}`);
  }
});
