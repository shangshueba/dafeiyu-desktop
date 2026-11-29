#!/usr/bin/env python3
"""
Build the 60 FPS multi-layer cutout rig (`layered-rig`) directly from original `atlas.png`.

Outputs:
  - assets/skins/dafeiyu/rig/<action>/<part>.png  (padded +28px RGBA layers sharing local pose frame)
  - test-results/rig-qa/rig-manifest.json         (manifest snippet for skin.json)
  - test-results/rig-qa/layers-qa-1.png           (poses 0..5 parts + rest-pose check on checkerboard)
  - test-results/rig-qa/layers-qa-2.png           (poses 6..11 parts + rest-pose check on checkerboard)
"""

from __future__ import annotations

import json
import math
import os
import shutil
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ATLAS_PATH = os.path.join(ROOT, "assets", "skins", "dafeiyu", "atlas.png")
RIG_DIR = os.path.join(ROOT, "assets", "skins", "dafeiyu", "rig")
QA_DIR = os.path.join(ROOT, "test-results", "rig-qa")
PAD = 28


def point_in_poly(x: float, y: float, poly: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if ((y1 > y) != (y2 > y)) and (x < (x2 - x1) * (y - y1) / (y2 - y1 + 1e-9) + x1):
            inside = not inside
    return inside


def poly_bbox(poly: list[tuple[float, float]], w: int, h: int, pad: int = 6) -> tuple[int, int, int, int]:
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return (
        max(0, int(math.floor(min(xs))) - pad),
        max(0, int(math.floor(min(ys))) - pad),
        min(w, int(math.ceil(max(xs))) + pad),
        min(h, int(math.ceil(max(ys))) + pad),
    )


def dist_to_poly_edges(x: float, y: float, poly: list[tuple[float, float]]) -> float:
    best = 1e9
    n = len(poly)
    for i in range(n):
        ax, ay = poly[i]
        bx, by = poly[(i + 1) % n]
        vx, vy = bx - ax, by - ay
        d2 = vx * vx + vy * vy
        u = 0.0 if d2 == 0 else max(0.0, min(1.0, ((x - ax) * vx + (y - ay) * vy) / d2))
        d = math.hypot(x - ax - u * vx, y - ay - u * vy)
        if d < best:
            best = d
    return best


def is_bright_hair_pixel(r: int, g: int, b: int) -> bool:
    """Luminous sky-blue / cyan / mid-cobalt wavy hair pixels."""
    return (b >= 150 and g >= 102 and r < 145) or (g >= 128 and b >= 145 and r < 140)


def is_cyan_hair_pixel(r: int, g: int, b: int) -> bool:
    """Bright sky-blue / cyan wavy hair curls (g - r >= 30), excluding periwinkle whale-tail highlights (g - r <= 26)."""
    return (b >= 135 and (g - r) >= 30 and r < 135) or (g >= 138 and b >= 150 and (g - r) >= 26 and r < 140)


def is_any_hair_pixel(r: int, g: int, b: int) -> bool:
    """Catches royal-blue & deep-cobalt upper hair while NOT matching dark charcoal-navy sleeves, peach skin, or white lace cuffs."""
    return is_bright_hair_pixel(r, g, b) or (b >= 118 and (b - r) >= 46 and r < 140)


def is_flowing_hair_tone(r: int, g: int, b: int) -> bool:
    """
    Vibrant sky-cyan & royal-blue flowing hair curls — strictly excludes slate-navy whale tail
    (all tail bodies have B<=143 & B-R<=82, and periwinkle underside highlights have G-R<=22 & B-R<=90).
    """
    if is_cyan_hair_pixel(r, g, b):
        return True
    # Vibrant cobalt hair has either strong cyan-green lift (g - r >= 34) or deep cobalt red (r <= 66);
    # muted periwinkle whale-tail belly highlights sit around r=74..105, g - r <= 30.
    return b >= 145 and (b - r) >= 91 and g >= 72 and (r <= 66 or (g - r) >= 34)


def is_white_frill_pixel(r: int, g: int, b: int) -> bool:
    """Protects the white maid headband frill and its soft slate-grey puff outlines."""
    return min(r, g, b) > 125 and (b - r) < 28


def is_white_frill_core(r: int, g: int, b: int) -> bool:
    """Pure white / cream headband puff interior pixels (excludes dark puff contours)."""
    return min(r, g, b) > 170 and (b - r) < 28


def is_pure_hair_pixel(r: int, g: int, b: int) -> bool:
    """Royal-blue, cobalt, and sky-cyan hair tones (excludes dark navy dress, peach cheeks, and white lace)."""
    return (b >= 105 and (b - r) >= 35 and r < 160)


def is_hair_or_dress_pixel(r: int, g: int, b: int) -> bool:
    """Accepts blue/cyan hair and dark-navy dress while rejecting peach face/cheeks and bright white lace."""
    return (b >= r - 6) and (r < 175 or (b - r >= 25))


def is_tail_tone(r: int, g: int, b: int) -> bool:
    """Dark slate-navy whale tail body + periwinkle underside highlight (excludes white lace, flowing hair, and gold bows)."""
    if min(r, g, b) > 142:
        return False  # white lace / skirt highlight
    if is_flowing_hair_tone(r, g, b):
        return False  # royal-blue & cyan wavy hair curls
    if r > g + 14 and r > 105:
        return False  # warm beige/gold ribbon bow
    return b <= 212 and g <= 148 and r <= 132


def find_connected_components(layer: Image.Image) -> list[list[tuple[int, int]]]:
    """Return 8-connected non-transparent pixel components."""
    from collections import deque
    w, h = layer.size
    lp = layer.load()
    seen = bytearray(w * h)
    comps: list[list[tuple[int, int]]] = []
    for sy in range(h):
        for sx in range(w):
            sidx = sy * w + sx
            if seen[sidx] or lp[sx, sy][3] == 0:
                seen[sidx] = 1
                continue
            q = deque([(sx, sy)])
            seen[sidx] = 1
            pts: list[tuple[int, int]] = []
            while q:
                x, y = q.popleft()
                pts.append((x, y))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h:
                            nidx = ny * w + nx
                            if not seen[nidx] and lp[nx, ny][3] > 0:
                                seen[nidx] = 1
                                q.append((nx, ny))
            comps.append(pts)
    return comps


def keep_largest_component(layer: Image.Image) -> Image.Image:
    """Keep only the single largest non-transparent component."""
    comps = find_connected_components(layer)
    if len(comps) <= 1:
        return layer
    largest_idx = max(range(len(comps)), key=lambda idx: len(comps[idx]))
    lp = layer.load()
    for idx, comp in enumerate(comps):
        if idx != largest_idx:
            for x, y in comp:
                lp[x, y] = (0, 0, 0, 0)
    return layer


def _comp_bbox(comp: list[tuple[int, int]]) -> tuple[int, int, int, int]:
    xs = [p[0] for p in comp]
    ys = [p[1] for p in comp]
    return min(xs), min(ys), max(xs), max(ys)


def clean_arm_layer(layer: Image.Image) -> Image.Image:
    """Keep the main hand/sleeve component (with warm skin pixels) + nearby sleeve/cuff pieces."""
    comps = find_connected_components(layer)
    if len(comps) <= 1:
        return layer
    lp = layer.load()

    def skin_count(comp: list[tuple[int, int]]) -> int:
        cnt = 0
        for x, y in comp:
            r, g, b, _ = lp[x, y]
            if r > b + 20 and r > 170:
                cnt += 1
        return cnt

    skin_comps = [idx for idx, c in enumerate(comps) if skin_count(c) >= 8]
    primary_idx = (
        max(skin_comps, key=lambda idx: len(comps[idx]))
        if skin_comps
        else max(range(len(comps)), key=lambda idx: len(comps[idx]))
    )
    bx0, by0, bx1, by1 = _comp_bbox(comps[primary_idx])
    for idx, comp in enumerate(comps):
        if idx == primary_idx:
            continue
        cx0, cy0, cx1, cy1 = _comp_bbox(comp)
        near = not (cx1 < bx0 - 3 or cx0 > bx1 + 3 or cy1 < by0 - 3 or cy0 > by1 + 3)
        if not (len(comp) >= 40 and near):
            for x, y in comp:
                lp[x, y] = (0, 0, 0, 0)
    return layer


def clean_tissue_layer(layer: Image.Image) -> Image.Image:
    """Keep largest tissue/hand component and nearby connected sleeve pieces."""
    comps = find_connected_components(layer)
    if len(comps) <= 1:
        return layer
    lp = layer.load()
    primary_idx = max(range(len(comps)), key=lambda idx: len(comps[idx]))
    bx0, by0, bx1, by1 = _comp_bbox(comps[primary_idx])
    for idx, comp in enumerate(comps):
        if idx == primary_idx:
            continue
        cx0, cy0, cx1, cy1 = _comp_bbox(comp)
        near = not (cx1 < bx0 - 3 or cx0 > bx1 + 3 or cy1 < by0 - 3 or cy0 > by1 + 3)
        if not (len(comp) >= 60 and near):
            for x, y in comp:
                lp[x, y] = (0, 0, 0, 0)
    return layer


def clean_tail_layer(layer: Image.Image, pivot: tuple[float, float]) -> Image.Image:
    """Keep ONLY the single largest contiguous tail body component near pivot."""
    comps = find_connected_components(layer)
    if len(comps) <= 1:
        return layer
    px, py = pivot[0] + PAD, pivot[1] + PAD
    # Pick component that has high pixel count and lies close to tail pivot
    largest_idx = max(
        range(len(comps)),
        key=lambda i: len(comps[i]) - 0.5 * min(math.hypot(x - px, y - py) for x, y in comps[i]),
    )
    lp = layer.load()
    for idx, comp in enumerate(comps):
        if idx != largest_idx:
            for x, y in comp:
                lp[x, y] = (0, 0, 0, 0)
    return layer


def compute_near_white_frill(pose_rgba: Image.Image, radius: int = 2) -> list[list[bool]]:
    """Mark pixels within `radius` px of bright opaque white maid headband frill."""
    w, h = pose_rgba.size
    sp = pose_rgba.load()
    near = [[False] * w for _ in range(h)]
    # Only scan top headband zone (y < 90) for speed & precision
    y_lim = min(h, 90)
    for y in range(y_lim):
        for x in range(w):
            r, g, b, a = sp[x, y]
            if a > 180 and is_white_frill_core(r, g, b):
                for dy in range(-radius, radius + 1):
                    ny = y + dy
                    if 0 <= ny < y_lim:
                        row = near[ny]
                        for dx in range(-radius, radius + 1):
                            nx = x + dx
                            if 0 <= nx < w:
                                row[nx] = True
    return near


def extract_ahoge_layer(
    pose_rgba: Image.Image,
    poly: list[tuple[float, float]],
    fallback_pivot: tuple[float, float],
    near_frill: list[list[bool]],
) -> tuple[Image.Image, list[float]]:
    """
    Extract the entire curved ahoge (including hanging needle tip) cleanly:
    1. Seed the single largest saturated blue core inside `poly`.
    2. Walk out to non-white attached pixels in open air freely (capturing 100% of sharp tip)
       and allow only 1-step outline border against white headband frill (zero headband outline leaks).
    3. Compute exact root pivot at the right-side stem base (no black square extend stub).
    """
    from collections import deque

    w, h = pose_rgba.size
    sp = pose_rgba.load()
    x0, y0, x1, y1 = poly_bbox(poly, w, h, pad=2)

    in_poly: set[tuple[int, int]] = set()
    blue_seed = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bp = blue_seed.load()
    for y in range(y0, y1):
        for x in range(x0, x1):
            r, g, b, a = sp[x, y]
            if a > 24 and point_in_poly(x + 0.5, y + 0.5, poly):
                in_poly.add((x, y))
                if a > 40 and not is_white_frill_pixel(r, g, b) and (b - r >= 20 and b >= 62):
                    bp[x, y] = (r, g, b, a)

    blue_comps = find_connected_components(blue_seed)
    if not blue_comps:
        return Image.new("RGBA", (w + PAD * 2, h + PAD * 2), (0, 0, 0, 0)), list(fallback_pivot)

    core_pts = set(max(blue_comps, key=len))
    selected: set[tuple[int, int]] = set(core_pts)

    xs_core = [x for x, _ in core_pts]
    ys_core = [y for _, y in core_pts]
    split_x = min(xs_core) + 0.55 * (max(xs_core) - min(xs_core))
    tip_cut_x = min(xs_core) + 0.42 * (max(xs_core) - min(xs_core))

    # Walk outward from core to capture sharp hanging left needle tip & clean AA edge in open air,
    # while never absorbing neutral-grey headband puff contour lines below the center arch.
    q = deque(core_pts)
    while q:
        x, y = q.popleft()
        is_core = (x, y) in core_pts
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                nx, ny = x + dx, y + dy
                if (nx, ny) not in in_poly or (nx, ny) in selected:
                    continue
                r, g, b, a = sp[nx, ny]
                if a <= 24 or is_white_frill_pixel(r, g, b):
                    continue
                if near_frill[ny][nx]:
                    # Against white headband frill: keep only stem-tinted edge adjacent to core (leave neutral puff outline on body)
                    if is_core and (b - r >= 12):
                        selected.add((nx, ny))
                elif nx >= tip_cut_x and (b - r) < 12 and not is_core:
                    # Do not chain onto neutral-grey puff outline pixels under center arch
                    continue
                else:
                    # Capture crisp hanging left needle tip & blue outer AA border in air
                    selected.add((nx, ny))
                    q.append((nx, ny))

    out = Image.new("RGBA", (w + PAD * 2, h + PAD * 2), (0, 0, 0, 0))
    dp = out.load()
    for x, y in selected:
        dp[x + PAD, y + PAD] = sp[x, y]

    # Compute exact stem root pivot in local pose space (right half of extracted ahoge)
    stem_pts = [(x, y) for x, y in selected if x >= split_x]
    if stem_pts:
        max_stem_y = max(y for _, y in stem_pts)
        base_pts = [(x, y) for x, y in stem_pts if y >= max_stem_y - 3]
        stem_cols = [
            sp[x, y][:3]
            for x, y in stem_pts
            if sp[x, y][3] > 200 and (sp[x, y][2] - sp[x, y][0]) >= 20
        ]
        if stem_cols:
            stem_cols.sort(key=lambda c: c[0] + c[1] + c[2])
            mr, mg, mb = stem_cols[len(stem_cols) // 2]
            stem_col = (mr, mg, mb, 255)
        else:
            stem_col = (42, 68, 138, 255)
        outline_col = (20, 28, 62, 255)

        min_bx = min(x for x, _ in base_pts)
        max_bx = max(x for x, _ in base_pts)
        ow, oh = out.size
        for dy in (1, 2, 3, 4):
            yy = max_stem_y + dy
            step_in = max(0, dy - 1)
            x0_d = min_bx + step_in
            x1_d = max_bx - step_in
            if x0_d > x1_d:
                mid_x = (min_bx + max_bx) // 2
                x0_d = x1_d = mid_x
            if not (0 <= yy + PAD < oh):
                continue
            for xx in range(x0_d, x1_d + 1):
                ox, oy = xx + PAD, yy + PAD
                if 0 <= ox < ow and dp[ox, oy][3] < 200:
                    dp[ox, oy] = outline_col if (dy == 4 or xx == x0_d or xx == x1_d) else stem_col

        piv_x = round(sum(x for x, _ in base_pts) / len(base_pts), 1)
        piv_y = round(max(12.0, max_stem_y - 0.5), 1)
        return out, [piv_x, piv_y]
    return out, list(fallback_pivot)


def extract_tail_layer(
    pose_rgba: Image.Image,
    poly: list[tuple[float, float]],
    pivot: tuple[float, float],
    fill_tail: tuple[str, int, int] | None = None,
    bridge_poly: list[tuple[float, float]] | None = None,
) -> Image.Image:
    """
    Extract contiguous whale tail cleanly via morphological opening (kills 1-3px hair outline wisps)
    + dark outer outline walk + strictly hair-occluded bridging & hidden root extension.
    """
    from collections import deque

    w, h = pose_rgba.size
    sp = pose_rgba.load()
    x0, y0, x1, y1 = poly_bbox(poly, w, h, pad=2)

    poly_mask = [[False] * w for _ in range(h)]
    raw_tail = [[False] * w for _ in range(h)]
    for y in range(y0, y1):
        for x in range(x0, x1):
            if point_in_poly(x + 0.5, y + 0.5, poly):
                poly_mask[y][x] = True
                r, g, b, a = sp[x, y]
                if a > 30 and is_tail_tone(r, g, b):
                    raw_tail[y][x] = True

    # Erode by 2px (Chebyshev radius 1 -> 3x3 full core + gentle pass) to snap thin 1-3px wisps cleanly
    core_img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    cp = core_img.load()
    eroded = [[False] * w for _ in range(h)]
    for y in range(max(1, y0), min(h - 1, y1)):
        for x in range(max(1, x0), min(w - 1, x1)):
            if not raw_tail[y][x]:
                continue
            ok = True
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if not raw_tail[y + dy][x + dx]:
                        ok = False
                        break
                if not ok:
                    break
            if ok:
                eroded[y][x] = True
                cp[x, y] = (255, 255, 255, 255)

    # Keep the single largest eroded tail fluke component near pivot
    comps = find_connected_components(core_img)
    if not comps:
        # Fallback if tail is very thin: single-pixel fallback without erosion
        selected = {(x, y) for y in range(y0, y1) for x in range(x0, x1) if raw_tail[y][x]}
    else:
        px_l, py_l = pivot[0], pivot[1]
        best_comp = max(
            comps,
            key=lambda c: len(c) - 1.5 * min(math.hypot(x - px_l, y - py_l) for x, y in c),
        )
        # Re-dilate selected eroded core by radius 3px within poly (not flowing hair, not white lace)
        selected = set(best_comp)
        for bx, by in best_comp:
            for dy in range(-3, 4):
                ny = by + dy
                if not (0 <= ny < h):
                    continue
                for dx in range(-3, 4):
                    nx = bx + dx
                    if 0 <= nx < w and poly_mask[ny][nx] and (nx, ny) not in selected:
                        r, g, b, a = sp[nx, ny]
                        if a > 20 and not is_flowing_hair_tone(r, g, b) and min(r, g, b) <= 155 and not (r > g + 14 and r > 105):
                            selected.add((nx, ny))

    # Capture crisp outer dark AA outline pixels touching air around tail
    outer_add: set[tuple[int, int]] = set()
    for sx, sy in list(selected):
        for dy in (-2, -1, 0, 1, 2):
            for dx in (-2, -1, 0, 1, 2):
                nx, ny = sx + dx, sy + dy
                if 0 <= nx < w and 0 <= ny < h and poly_mask[ny][nx] and (nx, ny) not in selected:
                    r, g, b, a = sp[nx, ny]
                    if a > 12 and not is_flowing_hair_tone(r, g, b) and min(r, g, b) <= 155 and (max(r, g, b) < 120 or raw_tail[ny][nx]):
                        if abs(dx) <= 1 and abs(dy) <= 1:
                            outer_add.add((nx, ny))
    selected |= outer_add

    out = Image.new("RGBA", (w + PAD * 2, h + PAD * 2), (0, 0, 0, 0))
    dp = out.load()
    for x, y in selected:
        dp[x + PAD, y + PAD] = sp[x, y]

    if fill_tail or bridge_poly:
        out = fill_tail_holes_and_bridge(out, pose_rgba, pivot, bridge_poly=bridge_poly)
        out = clean_tail_layer(out, pivot)
    return out


def fill_tail_holes_and_bridge(
    layer: Image.Image,
    pose_crop: Image.Image,
    pivot: tuple[float, float],
    bridge_poly: list[tuple[float, float]] | None = None,
) -> Image.Image:
    """Bridge hair-occluded upper tail boundary (strictly behind opaque hair) and fill strictly enclosed tail holes."""
    from collections import deque

    layer = clean_tail_layer(layer, pivot)
    w, h = layer.size
    pw, ph = pose_crop.size
    lp = layer.load()
    sp = pose_crop.load()
    px, py = round(pivot[0] + PAD), round(pivot[1] + PAD)

    samples = []
    for y in range(max(0, py - 42), min(h, py + 42)):
        for x in range(max(0, px - 48), min(w, px + 56)):
            r, g, b, a = lp[x, y]
            if a > 220 and 40 < r < 85 and 55 < g < 105 and 95 < b < 145:
                samples.append((r, g, b))
    if samples:
        samples.sort(key=lambda c: c[0] + c[1] + c[2])
        sr, sg, sb = samples[len(samples) // 2]
        tail_col = (sr, sg, sb, 255)
    else:
        tail_col = (60, 74, 114, 255)

    bridge_coords: set[tuple[int, int]] = set()
    if bridge_poly:
        bx0, by0, bx1, by1 = poly_bbox(bridge_poly, pw, ph, pad=1)
        for y in range(by0, by1):
            for x in range(bx0, bx1):
                if point_in_poly(x + 0.5, y + 0.5, bridge_poly):
                    ox, oy = x + PAD, y + PAD
                    # Strictly fill ONLY behind opaque flowing hair curls, NEVER into empty transparent air!
                    if lp[ox, oy][3] < 180 and sp[x, y][3] > 180 and is_flowing_hair_tone(*sp[x, y][:3]):
                        lp[ox, oy] = tail_col
                        bridge_coords.add((ox, oy))
        curl_gaps: set[tuple[int, int]] = set()
        for y in range(by0, by1):
            for x in range(bx0, bx1):
                if not point_in_poly(x + 0.5, y + 0.5, bridge_poly):
                    continue
                ox, oy = x + PAD, y + PAD
                if lp[ox, oy][3] < 180 and sp[x, y][3] <= 180:
                    has_l = any(0 <= x - k < pw and (lp[ox - k, oy][3] > 180 or sp[x - k, y][3] > 180) for k in range(1, 6))
                    has_r = any(0 <= x + k < pw and (lp[ox + k, oy][3] > 180 or sp[x + k, y][3] > 180) for k in range(1, 6))
                    has_u = any(0 <= y - k < ph and (lp[ox, oy - k][3] > 180 or sp[x, y - k][3] > 180) for k in range(1, 6))
                    has_d = any(0 <= y + k < ph and (lp[ox, oy + k][3] > 180 or sp[x, y + k][3] > 180) for k in range(1, 6))
                    if (has_l and has_r) or (has_u and has_d):
                        curl_gaps.add((ox, oy))
        for ox, oy in curl_gaps:
            lp[ox, oy] = tail_col
            bridge_coords.add((ox, oy))

    # Exterior BFS over transparent pixels to locate strictly enclosed interior tail holes
    visited = bytearray(w * h)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if lp[x, y][3] < 128 and not visited[y * w + x]:
                visited[y * w + x] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if lp[x, y][3] < 128 and not visited[y * w + x]:
                visited[y * w + x] = 1
                q.append((x, y))
    while q:
        x, y = q.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx] and lp[nx, ny][3] < 128:
                    visited[idx] = 1
                    q.append((nx, ny))

    for oy in range(h):
        for ox in range(w):
            if visited[oy * w + ox] or lp[ox, oy][3] >= 220:
                continue
            lx, ly = ox - PAD, oy - PAD
            if 0 <= lx < pw and 0 <= ly < ph and sp[lx, ly][3] > 128:
                sr, sg, sb, _ = sp[lx, ly]
                if is_tail_tone(sr, sg, sb) or (sb - sr >= 15 and max(sr, sg, sb) <= 175):
                    lp[ox, oy] = sp[lx, ly]
                    continue
            lp[ox, oy] = tail_col
            bridge_coords.add((ox, oy))

    # Smooth any hair-occluded / reconstructed tail coordinates into surrounding dark-navy gradient
    for _ in range(12):
        updates = {}
        for (ox, oy) in bridge_coords:
            sr = sg = sb = cnt = 0
            for nx, ny in ((ox - 1, oy), (ox + 1, oy), (ox, oy - 1), (ox, oy + 1)):
                if 0 <= nx < w and 0 <= ny < h and lp[nx, ny][3] > 200:
                    r, g, b, _ = lp[nx, ny]
                    sr += r; sg += g; sb += b; cnt += 1
            if cnt > 0:
                updates[(ox, oy)] = (sr // cnt, sg // cnt, sb // cnt, 255)
        for k, col in updates.items():
            lp[k[0], k[1]] = col

    return layer


def make_non_hair_occ(occ_img: Image.Image, keep_hair: bool = False) -> list[list[bool]]:
    """Build occlusion mask for tail-root backing, excluding floating cyan/cobalt hair curls unless `keep_hair=True`."""
    w, h = occ_img.size
    opx = occ_img.load()
    if keep_hair:
        return [[opx[x, y][3] > 180 for x in range(w)] for y in range(h)]

    raw_hair = [[opx[x, y][3] > 100 and is_flowing_hair_tone(*opx[x, y][:3]) for x in range(w)] for y in range(h)]
    near_hair = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            if raw_hair[y][x]:
                for dy in range(-3, 4):
                    ny = y + dy
                    if 0 <= ny < h:
                        for dx in range(-3, 4):
                            nx = x + dx
                            if 0 <= nx < w:
                                near_hair[ny][nx] = True

    res = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            r, g, b, a = opx[x, y]
            if a <= 180 or raw_hair[y][x]:
                continue
            if near_hair[y][x] and not is_white_frill_pixel(r, g, b) and not (r > 130 and g > 100):
                continue
            res[y][x] = True
    return res


def extend_tail_under_body(
    tail_img: Image.Image,
    occ_mask: Image.Image,
    pivot: tuple[float, float],
    direction: str,
    keep_hair: bool = False,
    reach: int = 26,
) -> Image.Image:
    """
    Non-hair anatomical tail-root extrusion: extend smooth stem backing strictly under `occ_root`
    (never gluing to floating hair curls), close micro-notches via morphological closing, extrude
    interior colors cleanly without dark outline zebra stripes, and finish with a crisp 1px border.
    """
    w, h = tail_img.size
    tp = tail_img.load()
    opx = occ_mask.load()
    tb = tail_img.getbbox()
    if not tb:
        return tail_img

    occ_root = make_non_hair_occ(occ_mask, keep_hair=keep_hair)
    occ_all = [[opx[x, y][3] > 180 for x in range(w)] for y in range(h)]
    tail_orig = [[tp[x, y][3] > 20 for x in range(w)] for y in range(h)]
    tail_opaque = [[tp[x, y][3] >= 220 for x in range(w)] for y in range(h)]

    m_ext: set[tuple[int, int]] = set()
    if direction == "tail_left":
        row_starts: dict[int, int] = {}
        for y in range(h):
            xs = [x for x in range(w) if tail_orig[y][x]]
            if not xs:
                continue
            lx = xs[0]
            if any(0 <= lx - k < w and occ_root[y][lx - k] for k in range(0, 7)):
                row_starts[y] = lx
        if row_starts:
            sy0, sy1 = min(row_starts), max(row_starts)
            for y in range(max(0, sy0 - 8), min(h, sy1 + 3)):
                if sy0 <= y <= sy1:
                    near_vals = [row_starts[yy] for yy in range(y - 3, y + 4) if yy in row_starts]
                    if near_vals:
                        sx = max(near_vals) + 2
                    else:
                        nearest_y = min(row_starts, key=lambda yy: abs(yy - y))
                        sx = row_starts[nearest_y] + 2
                    max_r = reach + 2
                elif y < sy0:
                    sx = row_starts[sy0] - (sy0 - y)
                    max_r = max(8, reach - (sy0 - y))
                else:
                    sx = row_starts[sy1]
                    max_r = reach
                for step in range(0, max_r + 1):
                    ux = sx - step
                    if not (0 <= ux < w):
                        break
                    if sy0 <= y <= sy1:
                        if tail_orig[y][ux]:
                            continue
                        if not occ_all[y][ux]:
                            if step > 6 or any(0 <= ux + k < w and occ_all[y][ux + k] for k in range(1, step + 1)):
                                break
                            continue
                        if not tail_opaque[y][ux] and ux >= 3 and occ_all[y][ux - 2]:
                            m_ext.add((ux, y))
                    else:
                        if not tail_orig[y][ux] and not occ_root[y][ux]:
                            if step > 6 or any(0 <= ux + k < w and occ_root[y][ux + k] for k in range(1, step + 1)):
                                break
                            continue
                        if occ_root[y][ux] and not tail_opaque[y][ux] and ux >= 3 and occ_all[y][ux - 2]:
                            m_ext.add((ux, y))
    elif direction == "tail_right":
        row_starts = {}
        for y in range(h):
            xs = [x for x in range(w) if tail_orig[y][x]]
            if not xs:
                continue
            rx = xs[-1]
            if any(0 <= rx + k < w and occ_root[y][rx + k] for k in range(0, 7)):
                row_starts[y] = rx
        if row_starts:
            sy0, sy1 = min(row_starts), max(row_starts)
            for y in range(max(0, sy0 - 8), min(h, sy1 + 3)):
                if sy0 <= y <= sy1:
                    near_vals = [row_starts[yy] for yy in range(y - 3, y + 4) if yy in row_starts]
                    if near_vals:
                        sx = min(near_vals) - 2
                    else:
                        nearest_y = min(row_starts, key=lambda yy: abs(yy - y))
                        sx = row_starts[nearest_y] - 2
                    max_r = reach + 2
                elif y < sy0:
                    sx = row_starts[sy0] + (sy0 - y)
                    max_r = max(8, reach - (sy0 - y))
                else:
                    sx = row_starts[sy1]
                    max_r = reach
                for step in range(0, max_r + 1):
                    ux = sx + step
                    if not (0 <= ux < w):
                        break
                    if sy0 <= y <= sy1:
                        if tail_orig[y][ux]:
                            continue
                        if not occ_all[y][ux]:
                            if step > 6 or any(0 <= ux - k < w and occ_all[y][ux - k] for k in range(1, step + 1)):
                                break
                            continue
                        if not tail_opaque[y][ux] and ux + 2 < w and occ_all[y][ux + 2]:
                            m_ext.add((ux, y))
                    else:
                        if not tail_orig[y][ux] and not occ_root[y][ux]:
                            if step > 6 or any(0 <= ux - k < w and occ_root[y][ux - k] for k in range(1, step + 1)):
                                break
                            continue
                        if occ_root[y][ux] and not tail_opaque[y][ux] and ux + 2 < w and occ_all[y][ux + 2]:
                            m_ext.add((ux, y))
    else:  # tail_up
        col_starts: dict[int, int] = {}
        for x in range(w):
            ys = [y for y in range(h) if tail_orig[y][x]]
            if not ys:
                continue
            ty = ys[0]
            if any(0 <= ty - k < h and occ_root[ty - k][x] for k in range(0, 7)):
                col_starts[x] = ty
        if col_starts:
            sx0, sx1 = min(col_starts), max(col_starts)
            for x in range(max(0, sx0 - 5), min(w, sx1 + 8)):
                if sx0 <= x <= sx1:
                    near_vals = [col_starts[xx] for xx in range(x - 3, x + 4) if xx in col_starts]
                    if near_vals:
                        sy = max(near_vals) + 2
                    else:
                        nearest_x = min(col_starts, key=lambda xx: abs(xx - x))
                        sy = col_starts[nearest_x] + 2
                    max_r = reach + 2
                elif x < sx0:
                    sy = col_starts[sx0] - (sx0 - x)
                    max_r = max(8, reach - (sx0 - x))
                else:
                    sy = col_starts[sx1] - (x - sx1)
                    max_r = max(8, reach - (x - sx1))
                for step in range(0, max_r + 1):
                    uy = sy - step
                    if not (0 <= uy < h):
                        break
                    if sx0 <= x <= sx1:
                        if tail_orig[uy][x]:
                            continue
                        if not occ_all[uy][x]:
                            if step > 6 or any(0 <= uy + k < h and occ_all[uy + k][x] for k in range(1, step + 1)):
                                break
                            continue
                        if not tail_opaque[uy][x] and uy >= 3 and occ_all[uy - 2][x]:
                            m_ext.add((x, uy))
                    else:
                        if not tail_orig[uy][x] and not occ_root[uy][x]:
                            if step > 6 or any(0 <= uy + k < h and occ_root[uy + k][x] for k in range(1, step + 1)):
                                break
                            continue
                        if occ_root[uy][x] and not tail_opaque[uy][x] and uy >= 3 and occ_all[uy - 2][x]:
                            m_ext.add((x, uy))

    if not m_ext:
        return clean_tail_layer(tail_img, pivot)

    # 1-pass morphological closing inside occ_all + guarantee zero Swiss-cheese holes under occluder
    ex0 = max(0, min(x for x, _ in m_ext) - 2)
    ey0 = max(0, min(y for _, y in m_ext) - 2)
    ex1 = min(w, max(x for x, _ in m_ext) + 3)
    ey1 = min(h, max(y for _, y in m_ext) + 3)
    combined = set(m_ext)
    for y in range(h):
        for x in range(w):
            if tail_orig[y][x]:
                combined.add((x, y))
    close_add: set[tuple[int, int]] = set()
    for uy in range(ey0, ey1):
        for ux in range(ex0, ex1):
            if occ_all[uy][ux] and not tail_opaque[uy][ux] and (ux, uy) not in m_ext:
                has_h = (ux - 1, uy) in combined and (ux + 1, uy) in combined
                has_v = (ux, uy - 1) in combined and (ux, uy + 1) in combined
                if has_h or has_v:
                    close_add.add((ux, uy))
    m_ext |= close_add
    combined |= close_add

    if direction in ("tail_left", "tail_right"):
        by_row: dict[int, list[int]] = {}
        for cx_c, cy_c in combined:
            by_row.setdefault(cy_c, []).append(cx_c)
        for ry_c, rxs in by_row.items():
            if len(rxs) < 2:
                continue
            rx0, rx1 = min(rxs), max(rxs)
            for rx_c in range(rx0 + 1, rx1):
                if occ_all[ry_c][rx_c] and not tail_opaque[ry_c][rx_c]:
                    m_ext.add((rx_c, ry_c))
    else:
        by_col: dict[int, list[int]] = {}
        for cx_c, cy_c in combined:
            by_col.setdefault(cx_c, []).append(cy_c)
        for rx_c, rys in by_col.items():
            if len(rys) < 2:
                continue
            ry0, ry1 = min(rys), max(rys)
            for ry_c in range(ry0 + 1, ry1):
                if occ_all[ry_c][rx_c] and not tail_opaque[ry_c][rx_c]:
                    m_ext.add((rx_c, ry_c))

    out = tail_img.copy()
    op = out.load()
    interior_ext: list[tuple[int, int]] = []
    for ux, uy in m_ext:
        best_score = 1e9
        best_col = None
        for pass_min in (52, 0):
            if direction == "tail_left":
                for dy in range(-12, 13):
                    ty = uy + dy
                    if not (0 <= ty < h):
                        continue
                    for tx in range(ux + 1, min(w, ux + 46)):
                        if tail_opaque[ty][tx] and max(tp[tx, ty][:3]) >= pass_min:
                            score = (tx - ux) + 3.0 * abs(dy)
                            if score < best_score:
                                best_score = score
                                best_col = tp[tx, ty][:3]
                            break
            elif direction == "tail_right":
                for dy in range(-12, 13):
                    ty = uy + dy
                    if not (0 <= ty < h):
                        continue
                    for tx in range(ux - 1, max(-1, ux - 46), -1):
                        if tail_opaque[ty][tx] and max(tp[tx, ty][:3]) >= pass_min:
                            score = (ux - tx) + 3.0 * abs(dy)
                            if score < best_score:
                                best_score = score
                                best_col = tp[tx, ty][:3]
                            break
            else:
                for dx in range(-12, 13):
                    tx = ux + dx
                    if not (0 <= tx < w):
                        continue
                    for ty in range(uy + 1, min(h, uy + 46)):
                        if tail_opaque[ty][tx] and max(tp[tx, ty][:3]) >= pass_min:
                            score = (ty - uy) + 3.0 * abs(dx)
                            if score < best_score:
                                best_score = score
                                best_col = tp[tx, ty][:3]
                            break
            if best_col is not None:
                break

        r, g, b = best_col if best_col is not None else (56, 70, 128)
        op[ux, uy] = (r, g, b, 255)
        interior_ext.append((ux, uy))

    for _ in range(4):
        updates = {}
        for ux, uy in interior_ext:
            sr = sg = sb = cnt = 0
            for nx, ny in ((ux - 1, uy), (ux + 1, uy), (ux, uy - 1), (ux, uy + 1)):
                if 0 <= nx < w and 0 <= ny < h and op[nx, ny][3] > 200 and max(op[nx, ny][:3]) >= 45:
                    r, g, b, _ = op[nx, ny]
                    sr += r; sg += g; sb += b; cnt += 1
            if cnt > 0:
                updates[(ux, uy)] = (sr // cnt, sg // cnt, sb // cnt, 255)
        for k, col in updates.items():
            op[k[0], k[1]] = col

    outline_pts: list[tuple[int, int]] = []
    for ux, uy in m_ext:
        if direction in ("tail_left", "tail_right"):
            if (uy - 1 < 0 or op[ux, uy - 1][3] < 120) or (uy + 1 >= h or op[ux, uy + 1][3] < 120):
                outline_pts.append((ux, uy))
        else:
            if (ux - 1 < 0 or op[ux - 1, uy][3] < 120) or (ux + 1 >= w or op[ux + 1, uy][3] < 120):
                outline_pts.append((ux, uy))
    for ux, uy in outline_pts:
        op[ux, uy] = (24, 30, 62, 255)

    return clean_tail_layer(out, pivot)


def is_ahoge_pixel(r: int, g: int, b: int) -> bool:
    """Deep/royal blue ahoge strand + dark outline (excludes white/pinkish maid headband frills)."""
    if r > 160 and g > 155 and b > 165:
        return False  # white/pale-lilac frill
    return (b - r >= 18) or (max(r, g, b) < 95 and b >= r)


def is_arm_pixel(r: int, g: int, b: int) -> bool:
    """Arm skin (#ffe...), dark navy sleeve (#1d..#3f), white cuff (#eef...), excluding all blue/cyan hair."""
    return not is_any_hair_pixel(r, g, b)


def passes_color_filter(cfilter: str, r: int, g: int, b: int) -> bool:
    if cfilter == "tail":
        return is_tail_tone(r, g, b)
    if cfilter == "tail_remove":
        return not is_flowing_hair_tone(r, g, b) and not is_white_frill_pixel(r, g, b)
    if cfilter == "ahoge":
        return is_ahoge_pixel(r, g, b)
    if cfilter == "arm":
        return is_arm_pixel(r, g, b)
    if cfilter == "tissue_tip":
        return not is_any_hair_pixel(r, g, b)
    return True


def extract_layer(
    pose_rgba: Image.Image,
    poly: list[tuple[float, float]],
    feather: float = 1.5,
    color_filter: str = "none",
) -> Image.Image:
    w, h = pose_rgba.size
    out = Image.new("RGBA", (w + PAD * 2, h + PAD * 2), (0, 0, 0, 0))
    sp = pose_rgba.load()
    dp = out.load()
    x0, y0, x1, y1 = poly_bbox(poly, w, h, pad=int(feather) + 3)

    for y in range(y0, y1):
        for x in range(x0, x1):
            r, g, b, a = sp[x, y]
            if a == 0:
                continue
            if not passes_color_filter(color_filter, r, g, b):
                continue

            inside = point_in_poly(x + 0.5, y + 0.5, poly)
            if not inside:
                if feather <= 0:
                    continue
                d = dist_to_poly_edges(x + 0.5, y + 0.5, poly)
                if d >= feather:
                    continue
                weight = max(0.0, min(1.0, 1.0 - d / feather))
            else:
                weight = 1.0

            na = round(a * weight)
            if na > 0:
                dp[x + PAD, y + PAD] = (r, g, b, na)
    return out


def extend_root(
    layer: Image.Image,
    pivot: tuple[float, float],
    direction: str,
    width: int,
    length: int,
    color: tuple[int, int, int, int] | None = None,
) -> Image.Image:
    """Extend hidden joint root behind body/skirt/headband so large rotations never expose a gap."""
    px, py = round(pivot[0] + PAD), round(pivot[1] + PAD)
    w, h = layer.size
    lp = layer.load()

    explicit_color = color is not None
    if color is None:
        samples = []
        for dy in range(-5, 6):
            for dx in range(-5, 6):
                xx, yy = px + dx, py + dy
                if 0 <= xx < w and 0 <= yy < h and lp[xx, yy][3] > 200:
                    samples.append(lp[xx, yy][:3])
        if samples:
            samples.sort(key=lambda c: c[0] + c[1] + c[2])
            sr, sg, sb = samples[len(samples) // 3]
            color = (sr, sg, sb, 255)
        else:
            color = (42, 52, 86, 255)

    if direction == "up":
        sample_y = min(h - 1, py + 5)
        for step in range(1, length + 1):
            ny = py - step
            if ny < 0:
                break
            taper = max(0.72, 1.0 - 0.14 * (step / max(1, length)))
            half_w = max(2, round((width * 0.5) * taper))
            shade = 1.0 - 0.22 * (step / max(1, length))
            for dx in range(-half_w, half_w + 1):
                xx = px + dx
                if 0 <= xx < w and lp[xx, ny][3] < 200:
                    if explicit_color:
                        if abs(dx) <= half_w - 1:
                            lp[xx, ny] = (round(color[0] * shade), round(color[1] * shade), round(color[2] * shade), 255)
                        continue
                    sx = min(w - 1, max(0, round(px + dx / max(0.72, taper))))
                    sr, sg, sb, sa = lp[sx, sample_y]
                    if sa > 160:
                        lp[xx, ny] = (round(sr * shade), round(sg * shade), round(sb * shade), 255)
                    elif abs(dx) <= half_w - 2:
                        lp[xx, ny] = color
    elif direction == "capsule_up":
        half_w = max(3, width // 2)
        cap_start = max(1, length - half_w)
        for step in range(1, length + 1):
            ny = py - step
            if ny < 0:
                break
            shade = 1.0 - 0.18 * (step / max(1, length))
            col = (round(color[0] * shade), round(color[1] * shade), round(color[2] * shade), 255)
            for dx in range(-half_w, half_w + 1):
                if step > cap_start:
                    dy_c = step - cap_start
                    if (dx / half_w) ** 2 + (dy_c / half_w) ** 2 > 1.0:
                        continue
                xx = px + dx
                if 0 <= xx < w and lp[xx, ny][3] < 200:
                    lp[xx, ny] = col
    elif direction == "cap":
        rad = max(4, width // 2)
        for dy in range(-rad, rad + 1):
            for dx in range(-rad, rad + 1):
                if dx * dx + dy * dy <= rad * rad:
                    xx, yy = px + dx, py + dy
                    if 0 <= xx < w and 0 <= yy < h and lp[xx, yy][3] < 200:
                        lp[xx, yy] = color
    elif direction == "tail_left":
        rad = max(4, width // 2)
        for step in range(length + 1):
            for dy in range(-rad, rad + 1):
                xx, yy = px - step, py + dy
                if 0 <= xx < w and 0 <= yy < h and lp[xx, yy][3] < 200:
                    lp[xx, yy] = color
    elif direction == "tail_right":
        rad = max(4, width // 2)
        for step in range(length + 1):
            for dy in range(-rad, rad + 1):
                xx, yy = px + step, py + dy
                if 0 <= xx < w and 0 <= yy < h and lp[xx, yy][3] < 200:
                    lp[xx, yy] = color
    elif direction == "down_root":
        rad = max(3, width // 2)
        for step in range(length + 1):
            for dx in range(-rad, rad + 1):
                xx, yy = px + dx, py + step
                if 0 <= xx < w and 0 <= yy < h and lp[xx, yy][3] < 200:
                    lp[xx, yy] = color
    return layer


def remove_and_inpaint_body(
    pose_rgba: Image.Image,
    patches: list[dict],
    near_frill: list[list[bool]] | None = None,
) -> Image.Image:
    """
    Create padded body sprite, erasing movable limb patches cleanly (via polygon or dilated exact mask)
    and reconstructing strictly enclosed interior wavy hair/dress behind arms & props via anisotropic
    2D harmonic relaxation while keeping exterior air 100% transparent.
    """
    w, h = pose_rgba.size
    orig_px = pose_rgba.load()
    out = Image.new("RGBA", (w + PAD * 2, h + PAD * 2), (0, 0, 0, 0))
    out.paste(pose_rgba, (PAD, PAD), pose_rgba)
    px = out.load()
    ow, oh = out.size

    removed_masks: list[tuple[dict, set[tuple[int, int]]]] = []
    all_removed: set[tuple[int, int]] = set()
    tail_sub_polys: list[list[tuple[float, float]]] = []
    ahoge_clean_zones: list[tuple[list[tuple[float, float]], float]] = []

    for patch in patches:
        mode = patch.get("mode", "transparent")
        coords: set[tuple[int, int]] = set()
        sub_mask = patch.get("subtract_mask")
        cfilter = patch.get("subtract_filter") or patch.get("color_filter", "none")

        if sub_mask is not None and patch.get("tail_mask_plus_poly"):
            # Combined mask + polygon subtraction for tails:
            # Erases both extracted tail pixels (dilated 1px) AND non-hair/non-frill tail pixels inside remove_poly.
            poly = patch["remove_poly"]
            tail_sub_polys.append(poly)
            sm = sub_mask.load()
            mb = sub_mask.getbbox()
            if mb:
                mx0, my0, mx1, my1 = mb
                for my in range(my0, my1):
                    for mx in range(mx0, mx1):
                        if sm[mx, my][3] <= 24:
                            continue
                        for dy in (-1, 0, 1):
                            ny = my + dy
                            if not (0 <= ny < oh):
                                continue
                            for dx in (-1, 0, 1):
                                nx = mx + dx
                                if not (0 <= nx < ow):
                                    continue
                                lx, ly = nx - PAD, ny - PAD
                                if not (0 <= lx < w and 0 <= ly < h):
                                    continue
                                if not point_in_poly(lx + 0.5, ly + 0.5, poly):
                                    continue
                                r, g, b, a = px[nx, ny]
                                if a == 0 or not passes_color_filter(cfilter, r, g, b):
                                    continue
                                px[nx, ny] = (0, 0, 0, 0)
                                coords.add((nx, ny))
            bx0, by0, bx1, by1 = poly_bbox(poly, w, h, pad=2)
            for y in range(by0, by1):
                for x in range(bx0, bx1):
                    ox, oy = x + PAD, y + PAD
                    r, g, b, a = px[ox, oy]
                    if a == 0 or not passes_color_filter(cfilter, r, g, b):
                        continue
                    if point_in_poly(x + 0.5, y + 0.5, poly):
                        px[ox, oy] = (0, 0, 0, 0)
                        coords.add((ox, oy))
        elif sub_mask is not None:
            sm = sub_mask.load()
            rad_default = int(patch.get("mask_dilate", 1))
            protect_frill = bool(patch.get("protect_white_frill", False))
            rpiv = patch.get("pivot") or [w / 2, 38]
            stem_x0 = round(rpiv[0] - 18) + PAD
            stem_x1 = round(rpiv[0] + 18) + PAD
            stem_y0 = round(rpiv[1] - 26) + PAD
            stem_y1 = round(rpiv[1] + 1) + PAD
            if protect_frill and patch.get("remove_poly"):
                ahoge_clean_zones.append((patch["remove_poly"], rpiv[1] + 2))
            mb = sub_mask.getbbox()
            if mb:
                mx0, my0, mx1, my1 = mb
                active: list[tuple[int, int]] = [
                    (mx, my)
                    for my in range(my0, my1)
                    for mx in range(mx0, mx1)
                    if sm[mx, my][3] > 24
                ]
                active_set = set(active)
                candidates: set[tuple[int, int]] = set()
                if rad_default <= 0:
                    candidates.update(active)
                else:
                    for mx, my in active:
                        in_stem = protect_frill and (stem_x0 <= mx <= stem_x1 and stem_y0 <= my <= stem_y1)
                        lx, ly = mx - PAD, my - PAD
                        on_frill = (
                            protect_frill
                            and near_frill is not None
                            and 0 <= lx < w
                            and 0 <= ly < h
                            and near_frill[ly][lx]
                        )
                        rad = 3 if in_stem else (0 if on_frill else rad_default)
                        if rad <= 0:
                            candidates.add((mx, my))
                            continue
                        for dy in range(-rad, rad + 1):
                            ny = my + dy
                            if 0 <= ny < oh and not (in_stem and ny > stem_y1):
                                for dx in range(-rad, rad + 1):
                                    nx = mx + dx
                                    if 0 <= nx < ow:
                                        if not in_stem:
                                            dlx, dly = nx - PAD, ny - PAD
                                            if (
                                                protect_frill
                                                and near_frill is not None
                                                and 0 <= dlx < w
                                                and 0 <= dly < h
                                                and near_frill[dly][dlx]
                                                and (nx, ny) not in active_set
                                            ):
                                                continue
                                        candidates.add((nx, ny))
                for ox, oy in candidates:
                    r, g, b, a = px[ox, oy]
                    if a == 0:
                        continue
                    if protect_frill:
                        if is_white_frill_core(r, g, b):
                            continue
                        in_stem = stem_x0 <= ox <= stem_x1 and stem_y0 <= oy <= stem_y1
                        if in_stem:
                            if (ox, oy) not in active_set and max(r, g, b) >= 145:
                                continue
                        elif is_white_frill_pixel(r, g, b):
                            continue
                    px[ox, oy] = (0, 0, 0, 0)
                    coords.add((ox, oy))
        else:
            poly = patch["remove_poly"]
            pad_expand = float(patch.get("expand_px", 1.0))
            bx0, by0, bx1, by1 = poly_bbox(poly, w, h, pad=int(pad_expand) + 3)
            for y in range(by0, by1):
                for x in range(bx0, bx1):
                    ox, oy = x + PAD, y + PAD
                    r, g, b, a = px[ox, oy]
                    if a == 0:
                        continue
                    if not passes_color_filter(cfilter, r, g, b):
                        continue
                    inside = point_in_poly(x + 0.5, y + 0.5, poly)
                    if inside or (pad_expand > 0 and dist_to_poly_edges(x + 0.5, y + 0.5, poly) <= pad_expand):
                        px[ox, oy] = (0, 0, 0, 0)
                        coords.add((ox, oy))

        all_removed |= coords
        if mode != "transparent" and coords:
            removed_masks.append((patch, coords))
        if patch.get("protect_white_frill") and coords:
            # Narrow horizontal bridge ONLY at the stem root notch so headband stays crisp white without grey smear
            bridged: set[tuple[int, int]] = set()
            rpiv = patch.get("pivot") or [w / 2, 38]
            rx0 = max(PAD, round(rpiv[0] - 10) + PAD)
            rx1 = min(ow - 1, round(rpiv[0] + 10) + PAD)
            ry0 = max(PAD + 20, round(rpiv[1] - 14) + PAD)
            ry1 = min(oh - 1, round(rpiv[1] + 4) + PAD)
            scan_coords = {(ox, oy) for ox, oy in coords if rx0 <= ox <= rx1 and ry0 <= oy <= ry1}
            for oy in range(ry0, ry1 + 1):
                for ox in range(rx0, rx1 + 1):
                    if px[ox, oy][3] > 180 and max(*px[ox, oy][:3]) < 145:
                        scan_coords.add((ox, oy))
            for ox, oy in sorted(scan_coords):
                left_w = right_w = None
                for step in range(1, 17):
                    nx = ox - step
                    if nx >= 0 and px[nx, oy][3] > 180 and is_white_frill_core(*px[nx, oy][:3]):
                        left_w = (step, *px[nx, oy][:3])
                        break
                    olx, oly = nx - PAD, oy - PAD
                    if nx < 0 or (
                        (nx, oy) not in all_removed
                        and (not (0 <= olx < w and 0 <= oly < h) or orig_px[olx, oly][3] == 0)
                    ):
                        break
                for step in range(1, 17):
                    nx = ox + step
                    if nx < ow and px[nx, oy][3] > 180 and is_white_frill_core(*px[nx, oy][:3]):
                        right_w = (step, *px[nx, oy][:3])
                        break
                    olx, oly = nx - PAD, oy - PAD
                    if nx >= ow or (
                        (nx, oy) not in all_removed
                        and (not (0 <= olx < w and 0 <= oly < h) or orig_px[olx, oly][3] == 0)
                    ):
                        break
                if left_w and right_w:
                    w1 = 1.0 / left_w[0]
                    w2 = 1.0 / right_w[0]
                    px[ox, oy] = (
                        round((left_w[1] * w1 + right_w[1] * w2) / (w1 + w2)),
                        round((left_w[2] * w1 + right_w[2] * w2) / (w1 + w2)),
                        round((left_w[3] * w1 + right_w[3] * w2) / (w1 + w2)),
                        255,
                    )
                    bridged.add((ox, oy))
            for _ in range(4):
                updates = {}
                for ox, oy in bridged:
                    sr = sg = sb = cnt = 0
                    for nx, ny in ((ox - 1, oy), (ox + 1, oy), (ox, oy - 1), (ox, oy + 1)):
                        if 0 <= nx < ow and 0 <= ny < oh:
                            if (nx, ny) in bridged or (px[nx, ny][3] > 200 and is_white_frill_core(*px[nx, ny][:3])):
                                r, g, b, _ = px[nx, ny]
                                sr += r; sg += g; sb += b; cnt += 1
                    if cnt > 0:
                        updates[(ox, oy)] = (sr // cnt, sg // cnt, sb // cnt, 255)
                for k, col in updates.items():
                    px[k[0], k[1]] = col

    # Detached-speck sweep on body: remove tiny isolated outline slivers trapped inside tail / ahoge subtraction zones
    if tail_sub_polys or ahoge_clean_zones:
        body_comps = find_connected_components(out)
        for comp in body_comps:
            if tail_sub_polys and len(comp) < 85 and all(
                0 <= (ox - PAD) < w
                and 0 <= (oy - PAD) < h
                and any(point_in_poly(ox - PAD + 0.5, oy - PAD + 0.5, tp) for tp in tail_sub_polys)
                for ox, oy in comp
            ):
                for ox, oy in comp:
                    px[ox, oy] = (0, 0, 0, 0)
            elif ahoge_clean_zones and len(comp) < 35 and all(
                0 <= (ox - PAD) < w
                and 0 <= (oy - PAD) < h
                and any(
                    (oy - PAD) <= max_y and point_in_poly(ox - PAD + 0.5, oy - PAD + 0.5, ap)
                    for ap, max_y in ahoge_clean_zones
                )
                for ox, oy in comp
            ):
                for ox, oy in comp:
                    px[ox, oy] = (0, 0, 0, 0)

    for patch, coords in removed_masks:
        mode = patch.get("mode", "hair")
        horiz_bias = bool(patch.get("horiz_bias", False))
        wv = 0.7 if horiz_bias else 1.8
        wh = 2.8 if horiz_bias else 1.0
        lv = 0.7 if horiz_bias else 2.0
        lh = 2.8 if horiz_bias else 1.0
        allow_fn = is_pure_hair_pixel if mode == "hair_only" else is_hair_or_dress_pixel
        hair_bounds = patch.get("fill_poly")
        cheek_poly = patch.get("cheek_poly")
        clone_shift = patch.get("hair_clone_shift")

        target_coords: set[tuple[int, int]] = set()
        for ox, oy in coords:
            lx, ly = ox - PAD, oy - PAD
            if not (0 <= lx < w and 0 <= ly < h):
                continue
            if orig_px[lx, ly][3] <= 128:
                continue
            if hair_bounds is not None and not point_in_poly(lx + 0.5, ly + 0.5, hair_bounds):
                continue
            target_coords.add((ox, oy))

        if not target_coords:
            continue

        cheek_coords: set[tuple[int, int]] = set()
        if cheek_poly is not None:
            for ox, oy in target_coords:
                if point_in_poly(ox - PAD + 0.5, oy - PAD + 0.5, cheek_poly):
                    cheek_coords.add((ox, oy))
        hair_coords = target_coords - cheek_coords

        if cheek_coords:
            def is_warm_cheek(r: int, g: int, b: int) -> bool:
                return r > 190 and r > b + 15

            cheek_seed: dict[tuple[int, int], tuple[int, int, int, int]] = {}
            for ox, oy in cheek_coords:
                ch_hits = []
                for dx, dy in ((0, -1), (0, 1), (-1, 0), (1, 0)):
                    for step in range(1, 28):
                        nx, ny = ox + dx * step, oy + dy * step
                        if not (0 <= nx < ow and 0 <= ny < oh):
                            break
                        if (nx, ny) in all_removed:
                            continue
                        pr, pg, pb, pa = px[nx, ny]
                        if pa > 200 and is_warm_cheek(pr, pg, pb):
                            ch_hits.append((step, pr, pg, pb))
                            break
                if ch_hits:
                    wr = wg = wb = wsum = 0.0
                    for dist, pr, pg, pb in ch_hits:
                        wgt = 1.0 / (dist + 1.0)
                        wr += pr * wgt; wg += pg * wgt; wb += pb * wgt; wsum += wgt
                    cheek_seed[(ox, oy)] = (round(wr / wsum), round(wg / wsum), round(wb / wsum), 255)
                else:
                    cheek_seed[(ox, oy)] = (252, 224, 214, 255)
            for k, col in cheek_seed.items():
                px[k[0], k[1]] = col
            for _ in range(15):
                updates = {}
                for ox, oy in cheek_coords:
                    sr = sg = sb = cnt = 0
                    for nx, ny in ((ox - 1, oy), (ox + 1, oy), (ox, oy - 1), (ox, oy + 1)):
                        if 0 <= nx < ow and 0 <= ny < oh and px[nx, ny][3] > 200:
                            r, g, b, _ = px[nx, ny]
                            if (nx, ny) in cheek_coords or is_warm_cheek(r, g, b):
                                sr += r; sg += g; sb += b; cnt += 1
                    if cnt > 0:
                        updates[(ox, oy)] = (sr // cnt, sg // cnt, sb // cnt, 255)
                for k, col in updates.items():
                    px[k[0], k[1]] = col

        target_coords = hair_coords
        if not target_coords:
            continue

        cloned_coords: set[tuple[int, int]] = set()
        if clone_shift is not None:
            sx_off, sy_off = clone_shift
            for ox, oy in target_coords:
                lx = ox - PAD + sx_off
                ly = oy - PAD + sy_off
                if 0 <= lx < w and 0 <= ly < h:
                    r, g, b, a = orig_px[lx, ly]
                    if a > 200 and is_pure_hair_pixel(r, g, b):
                        px[ox, oy] = (r, g, b, 255)
                        cloned_coords.add((ox, oy))

        ray_targets = target_coords - cloned_coords
        inpaint_data: dict[tuple[int, int], tuple[int, int, int, int]] = {}
        fallback_hits: dict[tuple[int, int], list[tuple[tuple[int, int, int, int], float]]] = {}
        for ox, oy in ray_targets:
            up_h = down_h = left_h = right_h = None
            up_a = down_a = left_a = right_a = None
            for step in range(1, 56):
                ny = oy - step
                if ny < 0:
                    break
                if (ox, ny) in all_removed:
                    continue
                pr, pg, pb, pa = px[ox, ny]
                if pa > 200:
                    if up_a is None:
                        up_a = (step, pr, pg, pb)
                    if allow_fn(pr, pg, pb):
                        up_h = (step, pr, pg, pb)
                        break
                    if step <= 3:
                        continue
                    break
                if pa == 0:
                    break
            for step in range(1, 56):
                ny = oy + step
                if ny >= oh:
                    break
                if (ox, ny) in all_removed:
                    continue
                pr, pg, pb, pa = px[ox, ny]
                if pa > 200:
                    if down_a is None:
                        down_a = (step, pr, pg, pb)
                    if allow_fn(pr, pg, pb):
                        down_h = (step, pr, pg, pb)
                        break
                    if step <= 3:
                        continue
                    break
                if pa == 0:
                    break
            for step in range(1, 46):
                nx = ox - step
                if nx < 0:
                    break
                if (nx, oy) in all_removed:
                    continue
                pr, pg, pb, pa = px[nx, oy]
                if pa > 200:
                    if left_a is None:
                        left_a = (step, pr, pg, pb)
                    if allow_fn(pr, pg, pb):
                        left_h = (step, pr, pg, pb)
                        break
                    if step <= 3:
                        continue
                    break
                if pa == 0:
                    break
            for step in range(1, 46):
                nx = ox + step
                if nx >= ow:
                    break
                if (nx, oy) in all_removed:
                    continue
                pr, pg, pb, pa = px[nx, oy]
                if pa > 200:
                    if right_a is None:
                        right_a = (step, pr, pg, pb)
                    if allow_fn(pr, pg, pb):
                        right_h = (step, pr, pg, pb)
                        break
                    if step <= 3:
                        continue
                    break
                if pa == 0:
                    break

            hair_hits = []
            if up_h is not None:
                hair_hits.append((up_h, wv))
            if down_h is not None:
                hair_hits.append((down_h, wv))
            if left_h is not None:
                hair_hits.append((left_h, wh))
            if right_h is not None:
                hair_hits.append((right_h, wh))

            any_hits = []
            if up_a is not None:
                any_hits.append((up_a, wv))
            if down_a is not None:
                any_hits.append((down_a, wv))
            if left_a is not None:
                any_hits.append((left_a, wh))
            if right_a is not None:
                any_hits.append((right_a, wh))

            chosen = hair_hits if hair_hits else []
            if not chosen and any_hits:
                fallback_hits[(ox, oy)] = any_hits
                continue
            if not chosen:
                continue

            wr = wg = wb = wsum = 0.0
            for (dist, pr, pg, pb), axis_w in chosen:
                wgt = axis_w / (dist + 1.0)
                wr += pr * wgt
                wg += pg * wgt
                wb += pb * wgt
                wsum += wgt
            inpaint_data[(ox, oy)] = (
                min(255, round(wr / wsum)),
                min(255, round(wg / wsum)),
                min(255, round(wb / wsum)),
                255,
            )

        for (ox, oy), col in inpaint_data.items():
            px[ox, oy] = col

        interior = set(inpaint_data.keys()) | cloned_coords
        rem = [c for c in target_coords if c not in interior]
        while rem:
            nxt_rem = []
            progressed = False
            for ox, oy in rem:
                wr = wg = wb = wsum = 0.0
                for dx, dy, aw in ((0, -1, lv), (0, 1, lv), (-1, 0, lh), (1, 0, lh)):
                    nx, ny = ox + dx, oy + dy
                    if 0 <= nx < ow and 0 <= ny < oh:
                        if (nx, ny) in interior:
                            r, g, b, _ = px[nx, ny]
                            wr += r * aw; wg += g * aw; wb += b * aw; wsum += aw
                        elif px[nx, ny][3] > 200 and (nx, ny) not in all_removed and allow_fn(*px[nx, ny][:3]):
                            r, g, b, _ = px[nx, ny]
                            wr += r * aw; wg += g * aw; wb += b * aw; wsum += aw
                if wsum > 0:
                    px[ox, oy] = (round(wr / wsum), round(wg / wsum), round(wb / wsum), 255)
                    interior.add((ox, oy))
                    progressed = True
                else:
                    nxt_rem.append((ox, oy))
            if not progressed:
                for ox, oy in nxt_rem:
                    hits = fallback_hits.get((ox, oy))
                    if hits:
                        wr = wg = wb = wsum = 0.0
                        for (dist, pr, pg, pb), axis_w in hits:
                            wgt = axis_w / (dist + 1.0)
                            wr += pr * wgt; wg += pg * wgt; wb += pb * wgt; wsum += wgt
                        px[ox, oy] = (min(255, round(wr / wsum)), min(255, round(wg / wsum)), min(255, round(wb / wsum)), 255)
                        interior.add((ox, oy))
                break
            rem = nxt_rem

        if clone_shift is not None:
            # Blend cloned hair edge subtly (within 3px of target_coords border) while keeping interior crisp
            edge_coords: set[tuple[int, int]] = set()
            for ox, oy in target_coords:
                if (ox, oy) not in interior:
                    continue
                for dy in range(-3, 4):
                    for dx in range(-3, 4):
                        if abs(dx) + abs(dy) <= 3 and (ox + dx, oy + dy) not in target_coords:
                            edge_coords.add((ox, oy))
                            break
                    if (ox, oy) in edge_coords:
                        break
            for _ in range(3):
                updates = {}
                for ox, oy in edge_coords:
                    wr = wg = wb = wsum = 0.0
                    for dx, dy, aw in ((0, -1, lv), (0, 1, lv), (-1, 0, lh), (1, 0, lh)):
                        nx, ny = ox + dx, oy + dy
                        if 0 <= nx < ow and 0 <= ny < oh and px[nx, ny][3] > 200:
                            r, g, b, _ = px[nx, ny]
                            if (nx, ny) in interior or allow_fn(r, g, b):
                                wr += r * aw; wg += g * aw; wb += b * aw; wsum += aw
                    if wsum > 0:
                        updates[(ox, oy)] = (round(wr / wsum), round(wg / wsum), round(wb / wsum), 255)
                for k, col in updates.items():
                    px[k[0], k[1]] = col
        else:
            # 35-pass anisotropic 2D Laplacian harmonic relaxation
            for _ in range(35):
                updates = {}
                for ox, oy in target_coords:
                    if (ox, oy) not in interior:
                        continue
                    wr = wg = wb = wsum = 0.0
                    for dx, dy, aw in ((0, -1, lv), (0, 1, lv), (-1, 0, lh), (1, 0, lh)):
                        nx, ny = ox + dx, oy + dy
                        if 0 <= nx < ow and 0 <= ny < oh and px[nx, ny][3] > 200:
                            r, g, b, _ = px[nx, ny]
                            if (nx, ny) in interior or allow_fn(r, g, b):
                                wr += r * aw; wg += g * aw; wb += b * aw; wsum += aw
                    if wsum > 0:
                        updates[(ox, oy)] = (round(wr / wsum), round(wg / wsum), round(wb / wsum), 255)
                for k, col in updates.items():
                    px[k[0], k[1]] = col

    return out


def make_alert_rear_leg(front_leg: Image.Image, front_pivot: tuple[float, float], rear_pivot: tuple[float, float]) -> Image.Image:
    """Create a depth-shaded symmetric full-length rear running leg anchored at rear_pivot (no clockwise tilt!)."""
    fpx, fpy = front_pivot[0] + PAD, front_pivot[1] + PAD
    rpx, rpy = rear_pivot[0] + PAD, rear_pivot[1] + PAD
    w, h = front_leg.size
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))

    tmp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    tmp.paste(front_leg, (round(w / 2 - fpx), round(h / 2 - fpy)), front_leg)

    rw, rh = round(w * 0.94), round(h * 0.94)
    scaled = tmp.resize((rw, rh), Image.Resampling.LANCZOS)

    sp = scaled.load()
    for y in range(rh):
        for x in range(rw):
            r, g, b, a = sp[x, y]
            if a > 0:
                sp[x, y] = (round(r * 0.88), round(g * 0.90), round(b * 0.95), a)

    canvas.paste(scaled, (round(rpx - rw / 2), round(rpy - rh / 2)), scaled)
    return canvas


def build_all():
    atlas = Image.open(ATLAS_PATH).convert("RGBA")
    if os.path.exists(RIG_DIR):
        shutil.rmtree(RIG_DIR)
    os.makedirs(RIG_DIR, exist_ok=True)
    os.makedirs(QA_DIR, exist_ok=True)

    # Pixel-measured coordinates from atlas-grid-1.png and atlas-grid-2.png
    specs = {
        "idle": {
            "rect": [42, 10, 301, 364],
            "eyes": [[103, 165, 22, 14], [168, 170, 22, 14]],
            "skin_sample": [142, 178],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [192, 306],
                    "poly": [(177, 330), (206, 312), (216, 286), (234, 266), (288, 240), (301, 240), (301, 358), (183, 358), (183, 343), (177, 342)],
                    "subtract_poly": [(177, 330), (206, 312), (218, 286), (242, 264), (288, 240), (301, 240), (301, 358), (183, 358), (183, 343), (177, 342)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_left", 16, 20),
                    "sweep_angles": (-18, 18),
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [150, 38],
                    "poly": [(68, 60), (68, 0), (176, 0), (176, 46), (124, 46), (104, 60)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
            ],
        },
        "sleep": {
            "rect": [403, 72, 327, 302],
            "parts": [],
        },
        "pat": {
            "rect": [767, 12, 301, 362],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [192, 308],
                    "poly": [(177, 330), (206, 312), (216, 288), (234, 268), (288, 242), (301, 242), (301, 358), (183, 358), (183, 343), (177, 342)],
                    "subtract_poly": [(177, 330), (206, 312), (218, 288), (242, 266), (288, 242), (301, 242), (301, 358), (183, 358), (183, 343), (177, 342)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_left", 16, 20),
                    "sweep_angles": (-22, 22),
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [120, 38],
                    "poly": [(32, 66), (32, 0), (144, 0), (144, 46), (92, 46), (68, 66)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "hands", "z": 3, "pivot": [148, 246],
                    "poly": [(116, 200), (162, 198), (176, 214), (174, 246), (148, 250), (118, 244), (112, 218)],
                    "inpaint": "none",
                },
            ],
        },
        "buy": {
            "rect": [1129, 7, 303, 367],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [204, 294],
                    "poly": [(208, 320), (232, 296), (222, 272), (240, 238), (264, 214), (294, 198), (303, 198), (303, 343), (232, 343), (218, 336)],
                    "subtract_poly": [(210, 320), (234, 296), (224, 274), (238, 268), (242, 238), (262, 214), (292, 198), (303, 198), (303, 343), (232, 343), (218, 336)],
                    "bridge_poly": [(224, 238), (258, 238), (256, 278), (224, 278)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_left", 16, 20),
                    "sweep_angles": (-22, 22),
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_L", "z": 1, "pivot": [96, 318],
                    "poly": [(76, 314), (110, 314), (108, 338), (80, 366), (44, 366), (46, 340)],
                    "subtract_poly": [(72, 322), (110, 322), (108, 340), (80, 367), (42, 367), (44, 338)],
                    "expand_px": 1.5,
                    "extend": ("up", 28, 20),
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_R", "z": 2, "pivot": [180, 318],
                    "poly": [(160, 314), (194, 314), (218, 350), (214, 366), (174, 366), (160, 338)],
                    "subtract_poly": [(160, 320), (194, 320), (219, 350), (215, 367), (174, 367), (160, 338)],
                    "expand_px": 1.5,
                    "extend": ("up", 28, 20),
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [126, 38],
                    "poly": [(36, 64), (36, 0), (148, 0), (148, 46), (96, 46), (72, 64)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "arm_L", "z": 5, "pivot": [94, 240],
                    "poly": [(52, 222), (68, 200), (96, 202), (102, 224), (102, 248), (66, 252), (50, 238)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 8, 0, (42, 52, 86, 255)),
                    "inpaint": "hair",
                },
                {
                    "id": "arm_R", "z": 6, "pivot": [184, 240],
                    "poly": [(176, 204), (198, 198), (216, 214), (216, 246), (194, 252), (176, 244), (174, 224)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 8, 0, (42, 52, 86, 255)),
                    "inpaint": "hair",
                },
            ],
        },
        "profit": {
            "rect": [32, 380, 329, 345],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [196, 284],
                    "poly": [(192, 296), (224, 274), (236, 256), (258, 248), (296, 252), (296, 330), (194, 330)],
                    "subtract_poly": [(194, 296), (224, 276), (238, 256), (258, 248), (296, 252), (296, 330), (194, 330)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_left", 16, 26),
                    "sweep_angles": (-22, 22),
                    "tail_body_only_occ": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_L", "z": 1, "pivot": [122, 286],
                    "poly": [(100, 284), (144, 282), (141, 294), (148, 305), (150, 314), (166, 316), (168, 336), (160, 345), (130, 345), (110, 330), (100, 308)],
                    "subtract_poly": [(106, 298), (144, 293), (150, 314), (167, 316), (169, 345), (110, 345), (100, 308)],
                    "expand_px": 1.5,
                    "extend": ("capsule_up", 26, 16, (242, 206, 200, 255)),
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_R", "z": 2, "pivot": [168, 276],
                    "poly": [(143, 280), (192, 268), (198, 302), (194, 317), (176, 323), (167, 318), (166, 315), (150, 313), (147, 304), (141, 294)],
                    "subtract_poly": [(145, 293), (191, 279), (199, 304), (194, 319), (176, 324), (167, 317), (150, 314)],
                    "expand_px": 1.5,
                    "extend": ("capsule_up", 24, 15, (242, 206, 200, 255)),
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [142, 30],
                    "poly": [(54, 58), (54, 0), (170, 0), (170, 42), (112, 42), (88, 58)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "arm_L", "z": 5, "pivot": [94, 192],
                    "poly": [(20, 134), (48, 128), (74, 160), (96, 178), (96, 204), (72, 202), (44, 174), (20, 162)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 8, 0, (42, 52, 86, 255)),
                    "inpaint": "hair",
                },
                {
                    "id": "arm_R", "z": 6, "pivot": [188, 200],
                    "poly": [(184, 184), (210, 166), (238, 146), (258, 152), (258, 184), (222, 204), (186, 212)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 8, 0, (42, 52, 86, 255)),
                    "inpaint": "hair",
                },
            ],
        },
        "close": {
            "rect": [403, 380, 304, 349],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [112, 294],
                    "poly": [(0, 234), (44, 246), (72, 250), (84, 282), (112, 304), (114, 334), (0, 334)],
                    "subtract_poly": [(0, 234), (44, 246), (72, 252), (82, 282), (112, 304), (114, 334), (0, 334)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_right", 16, 20),
                    "tail_reach": 22,
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [120, 38],
                    "poly": [(32, 66), (32, 0), (144, 0), (144, 46), (92, 46), (70, 66)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
            ],
        },
        "comfort": {
            "rect": [766, 377, 292, 352],
            "parts": [
                {
                    "id": "ahoge", "z": 7, "pivot": [120, 38],
                    "poly": [(34, 64), (34, 0), (142, 0), (142, 46), (92, 46), (70, 64)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "tissue", "z": 3, "pivot": [126, 224],
                    "poly": [(6, 258), (46, 228), (94, 210), (126, 218), (126, 250), (96, 258), (86, 286), (16, 282)],
                    "filter": "tissue_tip",
                    "clean_fn": "tissue",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "inpaint": "hair_only",
                    "fill_poly": [(34, 206), (130, 206), (130, 286), (34, 286)],
                },
            ],
        },
        "pout": {
            "rect": [1134, 374, 298, 355],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [202, 298],
                    "poly": [(204, 316), (226, 294), (216, 262), (246, 252), (288, 234), (298, 234), (298, 339), (206, 339)],
                    "subtract_poly": [(204, 316), (226, 294), (218, 264), (246, 254), (288, 234), (298, 234), (298, 339), (206, 339)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_left", 16, 20),
                    "sweep_angles": (-22, 22),
                    "tail_leg_lift_pad": 16,
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_L", "z": 1, "pivot": [106, 314],
                    "poly": [(84, 312), (124, 312), (120, 354), (78, 354)],
                    "subtract_poly": [(82, 321), (125, 321), (121, 355), (76, 355)],
                    "expand_px": 1.5,
                    "extend": ("up", 28, 20),
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_R", "z": 2, "pivot": [176, 314],
                    "poly": [(156, 312), (196, 312), (206, 354), (166, 354)],
                    "subtract_poly": [(156, 321), (198, 321), (208, 355), (166, 355)],
                    "expand_px": 1.5,
                    "extend": ("up", 28, 20),
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [128, 38],
                    "poly": [(40, 62), (40, 0), (152, 0), (152, 46), (100, 46), (76, 62)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
            ],
        },
        "alert": {
            "rect": [52, 730, 314, 344],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [194, 252],
                    "poly": [(186, 276), (202, 248), (202, 222), (218, 216), (238, 194), (272, 188), (272, 224), (240, 240), (272, 250), (272, 290), (186, 290)],
                    "subtract_poly": [(188, 276), (204, 248), (204, 222), (218, 218), (238, 194), (272, 188), (272, 224), (240, 240), (272, 250), (272, 290), (188, 290)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_left", 16, 22),
                    "sweep_angles": (-28, 16),
                    "tail_body_only_occ": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_L", "z": 2, "pivot": [118, 272],
                    "poly": [(96, 268), (138, 270), (130, 304), (96, 344), (60, 340), (60, 310), (86, 282)],
                    "subtract_poly": [(94, 279), (144, 279), (144, 310), (110, 345), (56, 344), (56, 306), (86, 282)],
                    "expand_px": 2.0,
                    "extend": ("capsule_up", 24, 22, (244, 210, 204, 255)),
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_R", "z": 1, "pivot": [148, 272],
                    "derived_from": ("leg_L", [118, 272]),
                    "subtract_poly": [(146, 278), (188, 278), (188, 308), (146, 308)],
                    "expand_px": 2.0,
                    "inpaint": "transparent",
                },
                {
                    "id": "arm_R", "z": 3, "pivot": [174, 205],
                    "poly": [(170, 190), (210, 190), (210, 220), (170, 220)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 10, 0, (42, 52, 86, 255)),
                    "inpaint": "hair_only",
                    "hair_clone_shift": (28, -4),
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [100, 36],
                    "poly": [(12, 62), (12, 0), (126, 0), (126, 44), (74, 44), (50, 62)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "arm_L", "z": 6, "pivot": [82, 200],
                    "poly": [(26, 158), (50, 160), (52, 188), (84, 196), (82, 220), (44, 218), (26, 196)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 8, 0, (42, 52, 86, 255)),
                    "inpaint": "hair_only",
                    "horiz_bias": True,
                    "cheek_poly": [(45, 156), (56, 156), (56, 190), (45, 190)],
                },
            ],
        },
        "news": {
            "rect": [402, 732, 307, 345],
            "eyes": [[111, 159, 18, 14], [173, 157, 18, 14]],
            "skin_sample": [145, 166],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [200, 296],
                    "poly": [(193, 314), (222, 294), (234, 278), (226, 264), (252, 274), (266, 258), (296, 248), (307, 248), (307, 336), (193, 336)],
                    "subtract_poly": [(193, 314), (224, 294), (236, 278), (232, 268), (252, 276), (266, 258), (296, 248), (307, 248), (307, 336), (193, 336)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_left", 16, 20),
                    "sweep_angles": (-18, 18),
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [136, 38],
                    "poly": [(46, 62), (46, 0), (160, 0), (160, 46), (106, 46), (82, 62)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "paper", "z": 3, "pivot": [148, 232],
                    "poly": [(42, 178), (116, 188), (184, 188), (246, 174), (248, 250), (150, 276), (42, 252)],
                    "inpaint": "none",
                },
            ],
        },
        "drag": {
            "rect": [762, 730, 313, 329],
            "eyes": [[112, 149, 21, 17], [176, 143, 21, 17]],
            "skin_sample": [148, 152],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [212, 260],
                    "poly": [(191, 268), (218, 260), (242, 260), (252, 274), (252, 329), (191, 329)],
                    "subtract_poly": [(191, 268), (218, 260), (242, 260), (250, 274), (250, 329), (191, 329)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_up", 12, 16),
                    "tail_body_only_occ": True,
                    "tail_keep_hair_occ": True,
                    "tail_reach": 24,
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_L", "z": 1, "pivot": [126, 268],
                    "poly": [(104, 264), (146, 264), (144, 318), (104, 318)],
                    "subtract_poly": [(102, 273), (146, 273), (145, 319), (102, 319)],
                    "expand_px": 1.5,
                    "extend": ("up", 30, 20),
                    "inpaint": "transparent",
                },
                {
                    "id": "leg_R", "z": 2, "pivot": [174, 266],
                    "poly": [(150, 262), (194, 262), (192, 316), (150, 316)],
                    "subtract_poly": [(150, 271), (195, 271), (193, 317), (150, 317)],
                    "expand_px": 1.5,
                    "extend": ("up", 30, 20),
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [136, 38],
                    "poly": [(46, 62), (46, 0), (160, 0), (160, 46), (106, 46), (82, 62)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
                {
                    "id": "arm_L", "z": 5, "pivot": [116, 198],
                    "poly": [(74, 178), (114, 176), (114, 214), (74, 214)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 8, 0, (42, 52, 86, 255)),
                    "inpaint": "hair",
                },
                {
                    "id": "arm_R", "z": 6, "pivot": [182, 196],
                    "poly": [(182, 176), (224, 178), (224, 214), (184, 214)],
                    "filter": "arm",
                    "clean_fn": "arm",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "extend": ("cap", 8, 0, (42, 52, 86, 255)),
                    "inpaint": "hair",
                },
            ],
        },
        "peek": {
            "rect": [1153, 734, 225, 343],
            "eyes": [[128, 176, 20, 16], [194, 158, 17, 15]],
            "skin_sample": [166, 174],
            "parts": [
                {
                    "id": "tail", "z": 0, "pivot": [116, 292],
                    "poly": [(0, 212), (56, 212), (76, 258), (118, 282), (124, 340), (0, 340)],
                    "subtract_poly": [(0, 212), (56, 212), (76, 258), (116, 298), (122, 340), (0, 340)],
                    "bridge_poly": [(50, 236), (82, 252), (102, 276), (102, 318), (54, 318)],
                    "filter": "tail",
                    "subtract_filter": "tail_remove",
                    "tail_mask_plus_poly": True,
                    "fill_tail": ("tail_right", 16, 20),
                    "tail_keep_hair_occ": True,
                    "tail_reach": 26,
                    "inpaint": "transparent",
                },
                {
                    "id": "ahoge", "z": 7, "pivot": [132, 38],
                    "poly": [(40, 62), (40, 0), (154, 0), (154, 46), (102, 46), (78, 62)],
                    "filter": "ahoge",
                    "mask_subtract": True,
                    "mask_dilate": 1,
                    "protect_white_frill": True,
                    "inpaint": "transparent",
                },
            ],
        },
    }

    manifest = {}
    qa_entries = []

    def sample_skin_hex(pose_crop: Image.Image, coord: list[int] | None) -> str | None:
        if not coord:
            return None
        cx, cy = coord
        sp = pose_crop.load()
        pw, ph = pose_crop.size
        samples = []
        for dy in range(-3, 4):
            for dx in range(-3, 4):
                xx, yy = cx + dx, cy + dy
                if 0 <= xx < pw and 0 <= yy < ph:
                    r, g, b, a = sp[xx, yy]
                    if a > 220 and r > 200 and g > 170 and b > 160:
                        samples.append((r, g, b))
        if not samples:
            return "#fde4dc"
        sr = sorted(c[0] for c in samples)[len(samples) // 2]
        sg = sorted(c[1] for c in samples)[len(samples) // 2]
        sb = sorted(c[2] for c in samples)[len(samples) // 2]
        return f"#{sr:02x}{sg:02x}{sb:02x}"

    for action, spec in specs.items():
        sx, sy, w, h = spec["rect"]
        pose_crop = atlas.crop((sx, sy, sx + w, sy + h))
        near_frill = compute_near_white_frill(pose_crop, radius=2)
        act_dir = os.path.join(RIG_DIR, action)
        os.makedirs(act_dir, exist_ok=True)

        extracted_imgs: dict[str, Image.Image] = {}
        subtract_patches: list[dict] = []
        parts_meta = []

        for p in spec["parts"]:
            pid = p["id"]
            raw_mask: Image.Image | None = None
            part_pivot = list(p["pivot"])
            if "derived_from" in p:
                src_id, src_piv = p["derived_from"]
                part_img = make_alert_rear_leg(extracted_imgs[src_id], tuple(src_piv), tuple(p["pivot"]))
            elif pid == "ahoge":
                part_img, part_pivot = extract_ahoge_layer(pose_crop, p["poly"], tuple(p["pivot"]), near_frill)
                raw_mask = part_img.copy()
            elif pid == "tail":
                part_img = extract_tail_layer(
                    pose_crop,
                    p["poly"],
                    tuple(p["pivot"]),
                    fill_tail=p.get("fill_tail"),
                    bridge_poly=p.get("bridge_poly"),
                )
                raw_mask = part_img.copy()
            else:
                part_img = extract_layer(
                    pose_crop,
                    p["poly"],
                    feather=p.get("feather", 1.5),
                    color_filter=p.get("filter", "none"),
                )
                if p.get("clean_fn") == "arm":
                    part_img = clean_arm_layer(part_img)
                elif p.get("clean_fn") == "tissue":
                    part_img = clean_tissue_layer(part_img)

                if p.get("mask_subtract"):
                    raw_mask = part_img.copy()

                if "extend" in p:
                    ext = p["extend"]
                    ext_dir, ext_w, ext_len = ext[0], ext[1], ext[2]
                    ext_col = ext[3] if len(ext) > 3 else None
                    part_img = extend_root(part_img, tuple(p["pivot"]), ext_dir, ext_w, ext_len, color=ext_col)

            extracted_imgs[pid] = part_img
            rel_file = f"rig/{action}/{pid}.png"
            part_img.save(os.path.join(ROOT, "assets", "skins", "dafeiyu", rel_file), "PNG")
            parts_meta.append({
                "id": pid,
                "file": rel_file,
                "pivot": part_pivot,
                "z": p["z"],
            })

            if p.get("inpaint", "transparent") != "none":
                subtract_patches.append({
                    "remove_poly": p.get("subtract_poly") or p["poly"],
                    "mode": p.get("inpaint", "transparent"),
                    "color_filter": p.get("filter", "none"),
                    "subtract_filter": p.get("subtract_filter"),
                    "fill_poly": p.get("fill_poly"),
                    "expand_px": p.get("expand_px", 1.0),
                    "subtract_mask": raw_mask,
                    "tail_mask_plus_poly": bool(p.get("tail_mask_plus_poly", False)),
                    "mask_dilate": p.get("mask_dilate", 1),
                    "protect_white_frill": p.get("protect_white_frill", False),
                    "pivot": part_pivot,
                    "horiz_bias": p.get("horiz_bias", False),
                    "cheek_poly": p.get("cheek_poly"),
                    "hair_clone_shift": p.get("hair_clone_shift"),
                })

        body_z = 2 if not spec["parts"] else max((p["z"] for p in spec["parts"] if p["id"] in {"tail", "leg_L", "leg_R", "arm_R"}), default=0) + 1
        if action == "pout":
            body_z = 4
        elif action == "alert":
            body_z = 5
        elif action in {"buy", "profit", "drag"}:
            body_z = 4

        body_img = remove_and_inpaint_body(pose_crop, subtract_patches, near_frill=near_frill)
        if "tail" in extracted_imgs:
            tspec = next(p for p in spec["parts"] if p["id"] == "tail")
            if tspec.get("tail_body_only_occ"):
                occ_mask = body_img
            else:
                occ_mask = body_img.copy()
                for pm in sorted(parts_meta, key=lambda item: item["z"]):
                    pid = pm["id"]
                    if pid not in {"tail", "ahoge"} and pid in extracted_imgs:
                        occ_mask = Image.alpha_composite(occ_mask, extracted_imgs[pid])
            tail_img = extend_tail_under_body(
                extracted_imgs["tail"],
                occ_mask,
                tuple(tspec["pivot"]),
                tspec["fill_tail"][0],
                keep_hair=bool(tspec.get("tail_keep_hair_occ", False)),
                reach=int(tspec.get("tail_reach", 26)),
            )
            extracted_imgs["tail"] = tail_img
            tail_img.save(os.path.join(ROOT, "assets", "skins", "dafeiyu", f"rig/{action}/tail.png"), "PNG")
        body_rel = f"rig/{action}/body.png"
        body_img.save(os.path.join(ROOT, "assets", "skins", "dafeiyu", body_rel), "PNG")
        parts_meta.append({
            "id": "body",
            "file": body_rel,
            "pivot": [round(w / 2, 1), round(h * 0.92, 1)],
            "z": body_z,
        })
        parts_meta.sort(key=lambda item: item["z"])
        extracted_imgs["body"] = body_img

        skin_hex = sample_skin_hex(pose_crop, spec.get("skin_sample"))
        manifest[action] = {
            "rect": spec["rect"],
            "pad": PAD,
            **({"eyes": spec["eyes"]} if "eyes" in spec else {}),
            **({"skinColor": skin_hex} if skin_hex else {}),
            "parts": parts_meta,
        }

        qa_entries.append((action, w, h, parts_meta, extracted_imgs))
        print(f"[OK] {action}: {len(parts_meta)} layers -> rig/{action}/")

    with open(os.path.join(QA_DIR, "rig-manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    skin_json_path = os.path.join(ROOT, "assets", "skins", "dafeiyu", "skin.json")
    if os.path.exists(skin_json_path):
        with open(skin_json_path, "r", encoding="utf-8") as f:
            skin_doc = json.load(f)
        skin_doc["rig"] = manifest
        with open(skin_json_path, "w", encoding="utf-8") as f:
            json.dump(skin_doc, f, indent=2, ensure_ascii=False)
            f.write("\n")
        print(f"Synced rig manifest into {skin_json_path}")

    # Use distinct dark-slate & mid-slate tiles so any smudge/gap shows starkly
    def render_qa_sheet(entries, out_path):
        thumb = 190
        max_cols = max(len(e[3]) + 1 for e in entries)
        sheet_w = 130 + max_cols * thumb
        sheet_h = len(entries) * thumb
        sheet = Image.new("RGBA", (sheet_w, sheet_h), (28, 40, 62, 255))
        draw = ImageDraw.Draw(sheet)

        for r_i, (action, w, h, pmeta, pimgs) in enumerate(entries):
            y0 = r_i * thumb
            draw.text((12, y0 + 14), f"{action}\n({len(pmeta)} parts)", fill=(255, 255, 255, 255))

            rest = Image.new("RGBA", (w + PAD * 2, h + PAD * 2), (0, 0, 0, 0))
            for pm in pmeta:
                rest = Image.alpha_composite(rest, pimgs[pm["id"]])

            tiles = [("REST", rest, None)] + [(pm["id"], pimgs[pm["id"]], pm["pivot"]) for pm in pmeta]
            for c_i, (label, im, piv) in enumerate(tiles):
                x0 = 130 + c_i * thumb
                if label == "REST":
                    bg = (242, 246, 252, 255)
                else:
                    bg = (42, 62, 92, 255) if (r_i + c_i) % 2 == 0 else (84, 110, 146, 255)
                draw.rectangle((x0, y0, x0 + thumb - 1, y0 + thumb - 1), fill=bg)
                scale = (thumb - 18) / max(im.width, im.height)
                nw, nh = round(im.width * scale), round(im.height * scale)
                ox = x0 + (thumb - nw) // 2
                oy = y0 + (thumb - nh) // 2
                small = im.resize((nw, nh), Image.Resampling.LANCZOS)
                sheet.paste(small, (ox, oy), small)
                if piv:
                    px_s = ox + round((piv[0] + PAD) * scale)
                    py_s = oy + round((piv[1] + PAD) * scale)
                    draw.line((px_s - 6, py_s, px_s + 6, py_s), fill=(255, 70, 90, 255), width=2)
                    draw.line((px_s, py_s - 6, px_s, py_s + 6), fill=(255, 70, 90, 255), width=2)
                tc = (22, 42, 82, 255) if label == "REST" else (240, 246, 255, 255)
                draw.text((x0 + 6, y0 + 4), label, fill=tc)

        sheet.save(out_path, "PNG")
        print(f"Saved {out_path}")

    render_qa_sheet(qa_entries[:6], os.path.join(QA_DIR, "layers-qa-1.png"))
    render_qa_sheet(qa_entries[6:], os.path.join(QA_DIR, "layers-qa-2.png"))


if __name__ == "__main__":
    build_all()
