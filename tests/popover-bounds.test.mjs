import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { POPOVER_WIDTH, POPOVER_HEIGHT, computePopoverPosition } = require('../src/shared/popover-bounds');

test('popover-bounds: places below menu bar on macOS and stays inside workArea', () => {
  const wa = { x: 0, y: 25, width: 1440, height: 875 };
  const pos = computePopoverPosition({
    trayBounds: { x: 1380, y: 0, width: 24, height: 24 },
    workArea: wa,
    platform: 'darwin'
  });
  assert.equal(pos.y, 30);
  assert.ok(pos.x >= wa.x + 8 && pos.x + POPOVER_WIDTH <= wa.x + wa.width - 8);
});

test('popover-bounds: places above bottom taskbar on Windows and handles overflow empty trayBounds', () => {
  const wa = { x: 0, y: 0, width: 1920, height: 1032 };
  const bottomPos = computePopoverPosition({
    trayBounds: { x: 1740, y: 1032, width: 24, height: 48 },
    cursorPoint: { x: 1752, y: 1056 },
    workArea: wa,
    platform: 'win32'
  });
  assert.equal(bottomPos.y, wa.height - POPOVER_HEIGHT - 8);
  assert.ok(bottomPos.x >= wa.x + 8 && bottomPos.x + POPOVER_WIDTH <= wa.x + wa.width - 8);

  // Empty trayBounds (tray overflow ^ menu): falls back to cursorPoint and stays strictly inside workArea
  const overflowPos = computePopoverPosition({
    trayBounds: { x: 0, y: 0, width: 0, height: 0 },
    cursorPoint: { x: 1860, y: 920 },
    workArea: wa,
    platform: 'win32'
  });
  assert.ok(overflowPos.x >= wa.x + 8 && overflowPos.x + POPOVER_WIDTH <= wa.x + wa.width - 8);
  assert.ok(overflowPos.y >= wa.y + 8 && overflowPos.y + POPOVER_HEIGHT <= wa.y + wa.height - 8);

  // Top-docked taskbar on Windows
  const topWa = { x: 0, y: 48, width: 1920, height: 1032 };
  const topPos = computePopoverPosition({
    trayBounds: { x: 1740, y: 0, width: 24, height: 48 },
    cursorPoint: { x: 1752, y: 24 },
    workArea: topWa,
    platform: 'win32'
  });
  assert.equal(topPos.y, topWa.y + 8);
});
