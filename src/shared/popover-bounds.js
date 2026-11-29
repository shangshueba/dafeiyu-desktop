/* Pure screen-bounds positioning for the status-bar / system-tray popover on macOS & Windows. */
(function (root) {
  'use strict';

  const POPOVER_WIDTH = 324;
  const POPOVER_HEIGHT = 486;

  function clamp(value, min, max) {
    if (max < min) return min;
    return Math.min(max, Math.max(min, value));
  }

  function hasValidBounds(bounds) {
    return Boolean(
      bounds &&
      Number.isFinite(bounds.x) &&
      Number.isFinite(bounds.y) &&
      Number(bounds.width) > 0 &&
      Number(bounds.height) > 0
    );
  }

  function computePopoverPosition({
    trayBounds = null,
    cursorPoint = null,
    workArea = null,
    platform = process.platform
  } = {}) {
    const wa = workArea && workArea.width > 0 && workArea.height > 0
      ? workArea
      : { x: 0, y: 25, width: 1440, height: 875 };

    if (platform === 'darwin') {
      const tb = hasValidBounds(trayBounds) ? trayBounds : { x: 800, y: 24, width: 24, height: 24 };
      const x = Math.round(
        clamp(tb.x + tb.width / 2 - POPOVER_WIDTH / 2, wa.x + 8, wa.x + wa.width - POPOVER_WIDTH - 8)
      );
      const y = Math.round(Math.max(wa.y + 4, tb.y + tb.height + 6));
      return { x, y };
    }

    // Windows: handle bottom/top/left/right taskbar AND empty trayBounds (overflow ^ menu).
    const anchor = hasValidBounds(trayBounds)
      ? trayBounds
      : (cursorPoint && Number.isFinite(cursorPoint.x) && Number.isFinite(cursorPoint.y))
        ? { x: cursorPoint.x - 12, y: cursorPoint.y - 12, width: 24, height: 24 }
        : { x: wa.x + wa.width - 32, y: wa.y + wa.height - 8, width: 24, height: 24 };

    const minX = wa.x + 8;
    const maxX = wa.x + wa.width - POPOVER_WIDTH - 8;
    const minY = wa.y + 8;
    const maxY = wa.y + wa.height - POPOVER_HEIGHT - 8;

    let x;
    let y;

    if (anchor.x + anchor.width <= wa.x + 24) {
      // Left-docked taskbar
      x = Math.round(minX);
      y = Math.round(clamp(anchor.y + anchor.height / 2 - POPOVER_HEIGHT / 2, minY, maxY));
    } else if (
      anchor.x >= wa.x + wa.width - 24 &&
      anchor.y > wa.y + 48 &&
      anchor.y + anchor.height < wa.y + wa.height - 48
    ) {
      // Right-docked taskbar
      x = Math.round(maxX);
      y = Math.round(clamp(anchor.y + anchor.height / 2 - POPOVER_HEIGHT / 2, minY, maxY));
    } else if (anchor.y + anchor.height / 2 < wa.y + wa.height / 2) {
      // Top-docked taskbar
      x = Math.round(clamp(anchor.x + anchor.width / 2 - POPOVER_WIDTH / 2, minX, maxX));
      y = Math.round(clamp(Math.max(anchor.y + anchor.height, wa.y) + 8, minY, maxY));
    } else {
      // Bottom-docked taskbar (default on Windows 10/11) or tray overflow popup
      x = Math.round(clamp(anchor.x + anchor.width / 2 - POPOVER_WIDTH / 2, minX, maxX));
      y = Math.round(clamp(Math.min(anchor.y, wa.y + wa.height) - POPOVER_HEIGHT - 8, minY, maxY));
    }

    return { x, y };
  }

  const api = {
    POPOVER_WIDTH,
    POPOVER_HEIGHT,
    computePopoverPosition
  };

  root.DafeiyuPopoverBounds = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
