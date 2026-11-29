import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PB = require('../src/shared/pet-bounds.js');

const DISPLAYS = [
  {
    id: 3,
    bounds: { x: 0, y: 0, width: 2560, height: 1080 },
    workArea: { x: 0, y: 30, width: 2560, height: 960 }
  },
  {
    id: 1,
    bounds: { x: 201, y: -858, width: 2048, height: 858 },
    workArea: { x: 201, y: -828, width: 2048, height: 828 }
  },
  {
    id: 2,
    bounds: { x: -900, y: -355, width: 900, height: 1600 },
    workArea: { x: -900, y: -325, width: 900, height: 1570 }
  }
];

test('pet-bounds: allows continuous dragging up from Display 3 onto top Display 1 without seam barrier', () => {
  // Moving upward across y=0 seam under Display 1 (x=500 is inside Display 1 [201..2249])
  const crossUp = PB.resolvePlacementFromCenter({ x: 500, y: -20 }, 180, DISPLAYS);
  assert.equal(crossUp.display.id, 1);
  assert.equal(crossUp.centerX, 500);
  assert.equal(crossUp.centerY, -20);

  // Reaching very top of Display 1 slides petY to 0 while keeping winY >= Display 1 workArea.y (-828)
  const topEdge = PB.resolvePlacementFromCenter({ x: 500, y: -900 }, 180, DISPLAYS);
  assert.equal(topEdge.display.id, 1);
  assert.equal(topEdge.winY, -828);
  assert.equal(topEdge.petY, 0);
  assert.equal(topEdge.winY + topEdge.petY, -828);
});

test('pet-bounds: allows continuous dragging left onto Display 2 and reaching screen edges', () => {
  // Moving left across x=0 seam onto Display 2 at y=200
  const crossLeft = PB.resolvePlacementFromCenter({ x: -12, y: 200 }, 180, DISPLAYS);
  assert.equal(crossLeft.display.id, 2);
  assert.equal(crossLeft.centerX, -12);
  assert.ok(crossLeft.winX >= DISPLAYS[2].bounds.x);
  assert.ok(crossLeft.winX + PB.PET_WIN_WIDTH <= DISPLAYS[2].bounds.x + DISPLAYS[2].bounds.width);
  assert.equal(crossLeft.winX + crossLeft.petX + 90, crossLeft.centerX);

  // Far left & top edge of Display 2
  const leftTop = PB.resolvePlacementFromCenter({ x: -1200, y: -500 }, 180, DISPLAYS);
  assert.equal(leftTop.display.id, 2);
  assert.equal(leftTop.centerX, -900 + 45);
  assert.equal(leftTop.winX, -900);
  assert.equal(leftTop.petX, -45);
  assert.equal(leftTop.winX + leftTop.petX + 90, leftTop.centerX);
  assert.equal(leftTop.winY + leftTop.petY, -325);
  assert.equal(leftTop.petY, 0);

  // Far bottom-right edge of Display 3 (including Dock zone y=1080-45)
  const bottomRight = PB.resolvePlacementFromCenter({ x: 3000, y: 1500 }, 180, DISPLAYS);
  assert.equal(bottomRight.display.id, 3);
  assert.equal(bottomRight.centerX, 2560 - 45);
  assert.equal(bottomRight.centerY, 1080 - 45);
  assert.equal(bottomRight.winX, 2560 - PB.PET_WIN_WIDTH);
  assert.equal(bottomRight.winX + bottomRight.petX + 90, bottomRight.centerX);
  assert.equal(bottomRight.petY, PB.defaultPetY(180));
});

test('pet-bounds: roundtrips normalized position cleanly across all 3 displays and edge corners', () => {
  const samples = [
    { x: 500, y: -738 },
    { x: 2200, y: -120 },
    { x: -855, y: -235 },
    { x: -45, y: -235 },
    { x: -500, y: 1555 },
    { x: 45, y: 1035 },
    { x: 2515, y: 1035 },
    { x: 1280, y: 500 }
  ];

  for (const pt of samples) {
    const pos = PB.computePositionFromCenter(pt, 180, DISPLAYS);
    const restored = PB.computePlacementFromPosition(pos, 180, DISPLAYS, DISPLAYS[0]);
    const expected = PB.clampPetCenter(pt, 180, DISPLAYS);
    assert.ok(restored.winX >= restored.display.bounds.x);
    assert.ok(restored.winX + PB.PET_WIN_WIDTH <= restored.display.bounds.x + restored.display.bounds.width);
    assert.ok(Math.abs(restored.winX + restored.petX + 90 - restored.centerX) <= 1);
    assert.ok(Math.abs(restored.centerX - expected.x) <= 1, `centerX mismatch for ${JSON.stringify(pt)}`);
    assert.ok(Math.abs(restored.centerY - expected.y) <= 1, `centerY mismatch for ${JSON.stringify(pt)}`);
  }
});

test('pet-bounds: isCursorInHitRects detects pet, menu, bubble, blank area pass-through, and fallback rect', () => {
  const winBounds = { x: 1000, y: 500, width: 440, height: 520 };
  const rects = [
    { left: 160, top: 340, right: 280, bottom: 480 }, // pet hit
    { left: 80, top: 40, right: 354, bottom: 320 }    // open context menu
  ];
  const fallback = { left: 130, top: 324, right: 310, bottom: 504 };

  // Inside pet hit
  assert.equal(PB.isCursorInHitRects({ x: 1200, y: 900 }, winBounds, rects, fallback), true);
  // Inside open menu (including close X area)
  assert.equal(PB.isCursorInHitRects({ x: 1340, y: 560 }, winBounds, rects, fallback), true);
  // In transparent blank margin of window -> pass through (false)
  assert.equal(PB.isCursorInHitRects({ x: 1015, y: 515 }, winBounds, rects, fallback), false);
  // Empty reported rects falls back to fallback rect
  assert.equal(PB.isCursorInHitRects({ x: 1200, y: 900 }, winBounds, [], fallback), true);
  assert.equal(PB.isCursorInHitRects({ x: 1015, y: 515 }, winBounds, [], fallback), false);
});

test('pet-bounds: computeRigViewportBounds, computePeekEdge & computeSafeNudge keep peek & poses inside screen edges', () => {
  // Extreme right screen edge (petX=305, size=180 => right visible edge at 384 rig units)
  const rightVis = PB.computeRigViewportBounds(305, 324, 180);
  assert.equal(rightVis.right, 384);

  // Dafeiyu peek (charW=286, preferredEdge=390) & CZ peek (charW=244, preferredEdge=373) stay inside [rightVis.left, rightVis.right]
  const dafeiyuRightEdge = PB.computePeekEdge({ preferredEdge: 390, charWidth: 286, visBounds: rightVis, margin: 10 });
  assert.ok(dafeiyuRightEdge <= rightVis.right - 10);
  assert.ok(dafeiyuRightEdge - 286 >= rightVis.left + 10);

  const czRightEdge = PB.computePeekEdge({ preferredEdge: 373, charWidth: 244, visBounds: rightVis, margin: 10 });
  assert.ok(czRightEdge <= rightVis.right - 10);
  assert.ok(czRightEdge - 244 >= rightVis.left + 10);

  // Extreme left screen edge (petX=-45, size=180 => left visible edge at 128 rig units)
  const leftVis = PB.computeRigViewportBounds(-45, 324, 180);
  assert.equal(leftVis.left, 128);
  const dafeiyuLeftEdge = PB.computePeekEdge({ preferredEdge: 390, charWidth: 286, visBounds: leftVis, margin: 10 });
  assert.ok(dafeiyuLeftEdge - 286 >= leftVis.left + 10);
  assert.ok(dafeiyuLeftEdge <= leftVis.right - 10);

  // Wide alert pose on right edge nudges inward; centered pose has zero nudge
  const wideNudge = PB.computeSafeNudge({ left: 20, right: 510, top: 20, bottom: 490 }, rightVis, 8);
  assert.equal(wideNudge.dx, (rightVis.right - 8) - 510);
  assert.equal(wideNudge.dy, 0);

  const centerVis = PB.computeRigViewportBounds(130, 324, 180);
  const centerNudge = PB.computeSafeNudge({ left: 20, right: 492, top: 20, bottom: 490 }, centerVis, 8);
  assert.deepEqual(centerNudge, { dx: 0, dy: 0 });

  // Profit jump at top edge (petY=0 => top visible edge at 0) nudges downward to keep head inside screen
  const topVis = PB.computeRigViewportBounds(130, 0, 180);
  const jumpNudge = PB.computeSafeNudge({ left: 40, right: 470, top: -64, bottom: 390 }, topVis, 8);
  assert.equal(jumpNudge.dx, 0);
  assert.equal(jumpNudge.dy, 72);
});
