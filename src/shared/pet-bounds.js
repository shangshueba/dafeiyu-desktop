/* Pure multi-display placement and edge-to-edge coordinate math for the desktop pet window. */
(function (root) {
  'use strict';

  const PET_WIN_WIDTH = 440;
  const PET_WIN_HEIGHT = 520;
  const DEFAULT_SIZE = 180;
  const SEAM_TOLERANCE_PX = 40;
  const SPAN_PADDING_PX = 20;

  function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  }

  function sanitizeSize(size) {
    return clampNumber(Number(size) || DEFAULT_SIZE, 100, 280);
  }

  function defaultPetX(size) {
    const safeSize = sanitizeSize(size);
    return Math.round((PET_WIN_WIDTH - safeSize) / 2);
  }

  function defaultPetY(size) {
    const safeSize = sanitizeSize(size);
    return Math.round(PET_WIN_HEIGHT - safeSize - 16);
  }

  function normalizeDisplays(displays) {
    if (Array.isArray(displays) && displays.length) {
      return displays.filter(d => d && d.bounds && d.bounds.width > 0 && d.bounds.height > 0);
    }
    return [{
      id: '0',
      bounds: { x: 0, y: 0, width: 1440, height: 900 },
      workArea: { x: 0, y: 25, width: 1440, height: 875 }
    }];
  }

  function isPointInDisplay(pt, display) {
    if (!pt || !display?.bounds) return false;
    const b = display.bounds;
    return pt.x >= b.x && pt.x < b.x + b.width && pt.y >= b.y && pt.y < b.y + b.height;
  }

  function isPointInAnyDisplay(pt, displays) {
    return normalizeDisplays(displays).some(d => isPointInDisplay(pt, d));
  }

  function nearestDisplayForPoint(pt, displays) {
    const list = normalizeDisplays(displays);
    for (const d of list) {
      if (isPointInDisplay(pt, d)) return d;
    }
    let best = list[0];
    let bestDist2 = Infinity;
    for (const d of list) {
      const b = d.bounds;
      const cx = Math.min(b.x + b.width, Math.max(b.x, pt.x));
      const cy = Math.min(b.y + b.height, Math.max(b.y, pt.y));
      const dist2 = (pt.x - cx) ** 2 + (pt.y - cy) ** 2;
      if (dist2 < bestDist2) {
        bestDist2 = dist2;
        best = d;
      }
    }
    return best;
  }

  function hasAdjacentDisplay(display, side, displays, coordHint) {
    const list = normalizeDisplays(displays);
    const b = display.bounds;
    const hasHint = Number.isFinite(coordHint);

    for (const other of list) {
      if (other === display || (other.id !== undefined && display.id !== undefined && String(other.id) === String(display.id))) {
        continue;
      }
      const ob = other.bounds;
      if (side === 'left') {
        if (Math.abs((ob.x + ob.width) - b.x) > SEAM_TOLERANCE_PX) continue;
        if (hasHint ? (coordHint >= ob.y - SPAN_PADDING_PX && coordHint <= ob.y + ob.height + SPAN_PADDING_PX) : (Math.min(b.y + b.height, ob.y + ob.height) > Math.max(b.y, ob.y))) {
          return true;
        }
      } else if (side === 'right') {
        if (Math.abs(ob.x - (b.x + b.width)) > SEAM_TOLERANCE_PX) continue;
        if (hasHint ? (coordHint >= ob.y - SPAN_PADDING_PX && coordHint <= ob.y + ob.height + SPAN_PADDING_PX) : (Math.min(b.y + b.height, ob.y + ob.height) > Math.max(b.y, ob.y))) {
          return true;
        }
      } else if (side === 'top') {
        if (Math.abs((ob.y + ob.height) - b.y) > SEAM_TOLERANCE_PX) continue;
        if (hasHint ? (coordHint >= ob.x - SPAN_PADDING_PX && coordHint <= ob.x + ob.width + SPAN_PADDING_PX) : (Math.min(b.x + b.width, ob.x + ob.width) > Math.max(b.x, ob.x))) {
          return true;
        }
      } else if (side === 'bottom') {
        if (Math.abs(ob.y - (b.y + b.height)) > SEAM_TOLERANCE_PX) continue;
        if (hasHint ? (coordHint >= ob.x - SPAN_PADDING_PX && coordHint <= ob.x + ob.width + SPAN_PADDING_PX) : (Math.min(b.x + b.width, ob.x + ob.width) > Math.max(b.x, ob.x))) {
          return true;
        }
      }
    }
    return false;
  }

  function getDisplayCenterLimits(display, size, displays, { x, y } = {}) {
    const safeSize = sanitizeSize(size);
    const edgePad = Math.round(safeSize * 0.25);
    const b = display.bounds;
    const wa = display.workArea || b;

    const hasLeft = hasAdjacentDisplay(display, 'left', displays, y);
    const hasRight = hasAdjacentDisplay(display, 'right', displays, y);
    const hasTop = hasAdjacentDisplay(display, 'top', displays, x);
    const hasBottom = hasAdjacentDisplay(display, 'bottom', displays, x);

    const minX = hasLeft ? b.x : b.x + edgePad;
    const maxX = hasRight ? b.x + b.width : b.x + b.width - edgePad;
    const minY = hasTop ? b.y : wa.y + Math.round(safeSize / 2);
    const maxY = hasBottom ? b.y + b.height : b.y + b.height - edgePad;

    return {
      minX,
      maxX: Math.max(minX, maxX),
      minY,
      maxY: Math.max(minY, maxY),
      hasLeft,
      hasRight,
      hasTop,
      hasBottom
    };
  }

  function clampPetCenter(center, size, displays) {
    const list = normalizeDisplays(displays);
    const pt = { x: Number(center?.x) || 0, y: Number(center?.y) || 0 };
    const display = nearestDisplayForPoint(pt, list);
    const limits = getDisplayCenterLimits(display, size, list, pt);
    return {
      x: Math.round(clampNumber(pt.x, limits.minX, limits.maxX)),
      y: Math.round(clampNumber(pt.y, limits.minY, limits.maxY))
    };
  }

  function resolvePlacementFromCenter(center, size, displays) {
    const list = normalizeDisplays(displays);
    const safeSize = sanitizeSize(size);
    const defY = defaultPetY(safeSize);
    const clamped = clampPetCenter(center, safeSize, list);
    const display = nearestDisplayForPoint(clamped, list);
    const b = display.bounds;
    const wa = display.workArea || b;
    const hasTop = hasAdjacentDisplay(display, 'top', list, clamped.x);

    const desiredPetLeft = Math.round(clamped.x - safeSize / 2);
    const desiredPetTop = Math.round(clamped.y - safeSize / 2);
    const rawWinX = Math.round(clamped.x - PET_WIN_WIDTH / 2);
    const winX = b.width >= PET_WIN_WIDTH
      ? Math.round(clampNumber(rawWinX, b.x, b.x + b.width - PET_WIN_WIDTH))
      : Math.round(b.x + (b.width - PET_WIN_WIDTH) / 2);
    const petX = Math.round(desiredPetLeft - winX);

    const topLimit = hasTop ? b.y : wa.y;
    const winY = Math.max(desiredPetTop - defY, topLimit);
    const petY = Math.round(clampNumber(desiredPetTop - winY, -Math.round(safeSize * 0.75), defY));

    return {
      winX,
      winY,
      petX,
      petY,
      centerX: clamped.x,
      centerY: clamped.y,
      display
    };
  }

  function computePositionFromCenter(center, size, displays) {
    const list = normalizeDisplays(displays);
    const safeSize = sanitizeSize(size);
    const clamped = clampPetCenter(center, safeSize, list);
    const display = nearestDisplayForPoint(clamped, list);
    const limitsX = getDisplayCenterLimits(display, safeSize, list, { y: clamped.y });
    const limitsY = getDisplayCenterLimits(display, safeSize, list, { x: clamped.x });

    const relX = limitsX.maxX > limitsX.minX
      ? clampNumber((clamped.x - limitsX.minX) / (limitsX.maxX - limitsX.minX), 0, 1)
      : 0.92;
    const relY = limitsY.maxY > limitsY.minY
      ? clampNumber((clamped.y - limitsY.minY) / (limitsY.maxY - limitsY.minY), 0, 1)
      : 0.88;

    return {
      displayId: String(display.id),
      relX,
      relY
    };
  }

  function computePlacementFromPosition(position, size, displays, primaryDisplay) {
    const list = normalizeDisplays(displays);
    const safeSize = sanitizeSize(size);
    const display = (position?.displayId
      ? list.find(d => String(d.id) === String(position.displayId))
      : null) || primaryDisplay || list[0];

    const relX = Number.isFinite(position?.relX) ? clampNumber(position.relX, 0, 1) : 0.92;
    const relY = Number.isFinite(position?.relY) ? clampNumber(position.relY, 0, 1) : 0.88;

    const limitsX0 = getDisplayCenterLimits(display, safeSize, list, {});
    const approxX = limitsX0.minX + relX * (limitsX0.maxX - limitsX0.minX);
    const limitsY0 = getDisplayCenterLimits(display, safeSize, list, { x: approxX });
    const approxY = limitsY0.minY + relY * (limitsY0.maxY - limitsY0.minY);

    const limitsX = getDisplayCenterLimits(display, safeSize, list, { y: approxY });
    const centerX = limitsX.minX + relX * (limitsX.maxX - limitsX.minX);
    const limitsY = getDisplayCenterLimits(display, safeSize, list, { x: centerX });
    const centerY = limitsY.minY + relY * (limitsY.maxY - limitsY.minY);

    return resolvePlacementFromCenter({ x: centerX, y: centerY }, safeSize, list);
  }

  function isCursorInHitRects(cursor, winBounds, rects, fallbackRect) {
    if (!cursor || !winBounds || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) {
      return false;
    }
    const lx = cursor.x - winBounds.x;
    const ly = cursor.y - winBounds.y;
    const list = Array.isArray(rects) && rects.length
      ? rects
      : (fallbackRect ? [fallbackRect] : []);
    for (const r of list) {
      if (!r) continue;
      if (lx >= r.left && lx <= r.right && ly >= r.top && ly <= r.bottom) {
        return true;
      }
    }
    return false;
  }

  function computeRigViewportBounds(petX, petY, size, winW = PET_WIN_WIDTH, winH = PET_WIN_HEIGHT) {
    const safeSize = sanitizeSize(size);
    const scale = 512 / safeSize;
    const px = Number.isFinite(petX) ? petX : defaultPetX(safeSize);
    const py = Number.isFinite(petY) ? petY : defaultPetY(safeSize);
    const left = Math.max(-256, Math.round((0 - px) * scale));
    const right = Math.min(768, Math.round((winW - px) * scale));
    const top = Math.max(-410, Math.round((0 - py) * scale));
    const bottom = Math.min(716, Math.round((winH - py) * scale));
    return { left, right, top, bottom };
  }

  function computePeekEdge({ preferredEdge = 390, charWidth = 260, visBounds = null, margin = 10 } = {}) {
    const vb = visBounds || { left: -256, right: 768, top: -410, bottom: 716 };
    const safeW = Math.max(40, Number(charWidth) || 260);
    const minEdge = Math.max(-246, vb.left + margin + safeW);
    const maxEdge = Math.min(758, vb.right - margin);
    if (maxEdge < minEdge) {
      return Math.round(clampNumber(maxEdge, -246, 758));
    }
    return Math.round(clampNumber(preferredEdge, minEdge, maxEdge));
  }

  function computeSafeNudge(box, visBounds, margin = 8) {
    if (!box || !visBounds) return { dx: 0, dy: 0 };
    let dx = 0;
    let dy = 0;
    const availW = visBounds.right - visBounds.left - margin * 2;
    const boxW = box.right - box.left;
    if (availW >= boxW) {
      if (box.right > visBounds.right - margin) {
        dx = (visBounds.right - margin) - box.right;
      } else if (box.left < visBounds.left + margin) {
        dx = (visBounds.left + margin) - box.left;
      }
    }
    const availH = visBounds.bottom - visBounds.top - margin * 2;
    const boxH = box.bottom - box.top;
    if (availH >= boxH) {
      if (box.top < visBounds.top + margin) {
        dy = (visBounds.top + margin) - box.top;
      } else if (box.bottom > visBounds.bottom - margin) {
        dy = (visBounds.bottom - margin) - box.bottom;
      }
    }
    return { dx: Math.round(dx), dy: Math.round(dy) };
  }

  const api = {
    PET_WIN_WIDTH,
    PET_WIN_HEIGHT,
    defaultPetX,
    defaultPetY,
    isPointInDisplay,
    isPointInAnyDisplay,
    nearestDisplayForPoint,
    hasAdjacentDisplay,
    getDisplayCenterLimits,
    clampPetCenter,
    resolvePlacementFromCenter,
    computePositionFromCenter,
    computePlacementFromPosition,
    isCursorInHitRects,
    computeRigViewportBounds,
    computePeekEdge,
    computeSafeNudge
  };

  root.DafeiyuPetBounds = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
