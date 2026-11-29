#!/usr/bin/env python3
"""Build 5 built-in character skins (cz, heyi, musk, jensen, trump) into 4x3 1536x1152 RGBA atlases."""

from collections import deque
import json
import math
import os
import shutil
from PIL import Image, ImageDraw

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SKINS_DIR = os.path.join(REPO_ROOT, "assets", "skins")
DAFEIYU_WAV = os.path.join(SKINS_DIR, "dafeiyu", "click.wav")
ART_BASE = os.environ.get("DAFEIYU_ART_BASE", os.path.join(REPO_ROOT, "art-sources"))

ACTION_ORDER = [
    "idle",     # 0
    "sleep",    # 1
    "pat",      # 2
    "buy",      # 3
    "profit",   # 4
    "close",    # 5
    "comfort",  # 6
    "pout",     # 7
    "alert",    # 8
    "news",     # 9
    "drag",     # 10
    "peek",     # 11
]

CELL_W = 384
CELL_H = 384
ATLAS_COLS = 4
ATLAS_ROWS = 3
ATLAS_W = CELL_W * ATLAS_COLS  # 1536
ATLAS_H = CELL_H * ATLAS_ROWS  # 1152


def is_bg_candidate(r, g, b):
    mn = r if r <= g else g
    if b < mn:
        mn = b
    if mn < 238:
        return False
    mx = r if r >= g else g
    if b > mx:
        mx = b
    return (mx - mn) <= 22


def remove_white_bg_floodfill(rgb_img):
    """Remove exterior white background via border BFS and 1-pass anti-alias fringe cleanup."""
    img = rgb_img.convert("RGB")
    w, h = img.size
    raw = img.tobytes()
    total = w * h
    bg = bytearray(total)
    q = deque()

    def try_seed(idx):
        if bg[idx]:
            return
        p = idx * 3
        if is_bg_candidate(raw[p], raw[p + 1], raw[p + 2]):
            bg[idx] = 1
            q.append(idx)

    for x in range(w):
        try_seed(x)
        try_seed((h - 1) * w + x)
    for y in range(1, h - 1):
        try_seed(y * w)
        try_seed(y * w + (w - 1))

    while q:
        idx = q.popleft()
        x = idx % w
        y = idx // w
        if x > 0:
            n = idx - 1
            if not bg[n]:
                p = n * 3
                if is_bg_candidate(raw[p], raw[p + 1], raw[p + 2]):
                    bg[n] = 1
                    q.append(n)
        if x + 1 < w:
            n = idx + 1
            if not bg[n]:
                p = n * 3
                if is_bg_candidate(raw[p], raw[p + 1], raw[p + 2]):
                    bg[n] = 1
                    q.append(n)
        if y > 0:
            n = idx - w
            if not bg[n]:
                p = n * 3
                if is_bg_candidate(raw[p], raw[p + 1], raw[p + 2]):
                    bg[n] = 1
                    q.append(n)
        if y + 1 < h:
            n = idx + w
            if not bg[n]:
                p = n * 3
                if is_bg_candidate(raw[p], raw[p + 1], raw[p + 2]):
                    bg[n] = 1
                    q.append(n)

    out = bytearray(total * 4)
    for idx in range(total):
        o = idx * 4
        if bg[idx]:
            out[o] = 0
            out[o + 1] = 0
            out[o + 2] = 0
            out[o + 3] = 0
        else:
            p = idx * 3
            out[o] = raw[p]
            out[o + 1] = raw[p + 1]
            out[o + 2] = raw[p + 2]
            out[o + 3] = 255

    return Image.frombytes("RGBA", (w, h), bytes(out))


INTERIOR_HOLE_SEEDS = {
    ("cz", "sleep"): [(261, 151)],
    ("cz", "pat"): [(265, 127)],
    ("cz", "buy"): [(229, 159)],
    ("cz", "profit"): [(138, 141), (243, 140)],
    ("cz", "comfort"): [(186, 235)],
    ("cz", "alert"): [(259, 137), (260, 127)],
    ("heyi", "idle"): [(197, 330), (119, 171), (269, 180), (117, 214)],
    ("heyi", "sleep"): [(98, 198), (289, 214), (262, 334), (93, 249)],
    ("heyi", "pat"): [(198, 329), (113, 176), (275, 185), (111, 218)],
    ("heyi", "buy"): [(104, 176), (269, 186), (102, 220)],
    ("heyi", "profit"): [(286, 147), (101, 147), (93, 180), (286, 177)],
    ("heyi", "close"): [(120, 157), (275, 180), (112, 199)],
    ("heyi", "comfort"): [(183, 327), (108, 165), (264, 173), (105, 206)],
    ("heyi", "pout"): [(197, 328), (116, 172), (271, 181), (113, 214)],
    ("heyi", "alert"): [(274, 96), (117, 199)],
    ("heyi", "news"): [(198, 330), (116, 173), (274, 186), (114, 214), (272, 217)],
    ("heyi", "drag"): [(90, 179), (264, 167), (92, 222), (265, 197)],
    ("heyi", "peek"): [(206, 226), (214, 276)],
    ("musk", "idle"): [(238, 230)],
    ("musk", "pat"): [(145, 167), (233, 249), (239, 269)],
    ("musk", "buy"): [(137, 121)],
    ("musk", "profit"): [(241, 159), (136, 157), (127, 151)],
    ("musk", "alert"): [(185, 285)],
    ("jensen", "idle"): [(247, 255), (246, 246)],
    ("jensen", "pat"): [(241, 279), (242, 254)],
    ("jensen", "profit"): [(243, 150), (136, 150), (231, 159)],
    ("jensen", "comfort"): [(254, 279), (255, 250), (256, 259)],
    ("trump", "alert"): [(237, 182)],
}


def remove_interior_holes(pose_rgba, seeds, x_off, y_off, scale, label):
    """Remove enclosed white background pockets at pre-downscale resolution using verified 384x384 seeds."""
    if not seeds:
        return pose_rgba
    cw, ch = pose_rgba.size
    buf = bytearray(pose_rgba.tobytes())
    max_hole = max(120, int(0.06 * cw * ch))

    for cx, cy in seeds:
        sx = int(round((cx - x_off) / scale))
        sy = int(round((cy - y_off) / scale))
        candidates = []
        for dy in range(-5, 6):
            py = sy + dy
            if not (0 <= py < ch):
                continue
            for dx in range(-5, 6):
                px = sx + dx
                if not (0 <= px < cw):
                    continue
                idx = py * cw + px
                o = idx * 4
                r, g, b, a = buf[o], buf[o + 1], buf[o + 2], buf[o + 3]
                if a > 120:
                    mn = min(r, g, b)
                    mx = max(r, g, b)
                    if mn >= 218 and (mx - mn) <= 32:
                        dist2 = dx * dx + dy * dy
                        lum = r + g + b
                        candidates.append((dist2, -lum, idx))

        if not candidates:
            print(f"[hole] {label} seed ({cx},{cy}) -> ({sx},{sy}): no neutral white pixel found")
            continue

        candidates.sort()
        start_idx = candidates[0][2]

        q = deque([start_idx])
        visited = {start_idx}
        aborted = False
        while q:
            idx = q.popleft()
            if len(visited) > max_hole:
                aborted = True
                break
            x = idx % cw
            y = idx // cw
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < cw and 0 <= ny < ch:
                    n = ny * cw + nx
                    if n in visited:
                        continue
                    o = n * 4
                    a = buf[o + 3]
                    if a > 0:
                        r, g, b = buf[o], buf[o + 1], buf[o + 2]
                        if min(r, g, b) >= 215 and (max(r, g, b) - min(r, g, b)) <= 34:
                            visited.add(n)
                            q.append(n)

        if aborted:
            print(f"[hole] WARNING: {label} seed ({cx},{cy}) exceeded max_hole={max_hole}, aborted!")
            continue

        for idx in visited:
            o = idx * 4
            buf[o] = 0
            buf[o + 1] = 0
            buf[o + 2] = 0
            buf[o + 3] = 0

    return Image.frombytes("RGBA", (cw, ch), bytes(buf))


def defringe_white_matte(rgba_img):
    """Color-aware 2-pass white-matte decontamination on exterior and punched interior edges."""
    w, h = rgba_img.size
    src = bytearray(rgba_img.tobytes())
    total = w * h

    for i in range(total):
        if src[i * 4 + 3] == 0:
            o = i * 4
            src[o] = 0
            src[o + 1] = 0
            src[o + 2] = 0

    touch_bg = bytearray(total)
    for y in range(h):
        row_off = y * w
        for x in range(w):
            i = row_off + x
            if src[i * 4 + 3] == 0:
                continue
            if (
                (x > 0 and src[(i - 1) * 4 + 3] == 0)
                or (x + 1 < w and src[(i + 1) * 4 + 3] == 0)
                or (y > 0 and src[(i - w) * 4 + 3] == 0)
                or (y + 1 < h and src[(i + w) * 4 + 3] == 0)
            ):
                touch_bg[i] = 1

    def darkest_neighbor(x, y):
        deep_best = None
        any_best = None
        for dy in (-1, 0, 1):
            ny = y + dy
            if not (0 <= ny < h):
                continue
            for dx in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                nx = x + dx
                if not (0 <= nx < w):
                    continue
                ni = ny * w + nx
                no = ni * 4
                if src[no + 3] >= 200:
                    r, g, b = src[no], src[no + 1], src[no + 2]
                    s = r + g + b
                    if touch_bg[ni] == 0:
                        if deep_best is None or s < deep_best[0]:
                            deep_best = (s, r, g, b)
                    if any_best is None or s < any_best[0]:
                        any_best = (s, r, g, b)
        chosen = deep_best if deep_best is not None else any_best
        if chosen is None:
            return None
        return chosen[1], chosen[2], chosen[3], chosen[0] / 3.0

    dst = bytearray(src)
    pass1_modified_low = bytearray(total)

    # Pass 1: pixels 4-adjacent to alpha == 0
    for y in range(h):
        row_off = y * w
        for x in range(w):
            i = row_off + x
            if not touch_bg[i]:
                continue
            o = i * 4
            r, g, b, oa = src[o], src[o + 1], src[o + 2], src[o + 3]
            lum = (r + g + b) / 3.0
            mn = min(r, g, b)
            mx = max(r, g, b)
            nb = darkest_neighbor(x, y)

            if mn >= 225 and (mx - mn) <= 28:
                a = max(0.0, min(1.0, (246.0 - lum) / 42.0))
                if a <= 0.04:
                    dst[o] = 0
                    dst[o + 1] = 0
                    dst[o + 2] = 0
                    dst[o + 3] = 0
                    pass1_modified_low[i] = 1
                elif nb is not None and nb[3] < 190:
                    fr, fg, fb, _ = nb
                    new_a = int(round(a * oa))
                    dst[o] = fr
                    dst[o + 1] = fg
                    dst[o + 2] = fb
                    dst[o + 3] = new_a
                    if new_a < 170:
                        pass1_modified_low[i] = 1
                else:
                    denom = a if a > 0.2 else 0.2
                    inv = 255.0 * (1.0 - a)
                    new_a = int(round(a * oa))
                    dst[o] = max(0, min(255, int((r - inv) / denom)))
                    dst[o + 1] = max(0, min(255, int((g - inv) / denom)))
                    dst[o + 2] = max(0, min(255, int((b - inv) / denom)))
                    dst[o + 3] = new_a
                    if new_a < 170:
                        pass1_modified_low[i] = 1
            elif nb is not None:
                fr, fg, fb, flum = nb
                if flum < 180 and lum > flum + 22 and r >= fr - 10 and g >= fg - 10 and b >= fb - 10:
                    a = max(0.04, min(1.0, (255.0 - lum) / max(1.0, 255.0 - flum)))
                    new_a = int(round(a * oa))
                    dst[o] = fr
                    dst[o + 1] = fg
                    dst[o + 2] = fb
                    dst[o + 3] = new_a
                    if new_a < 170:
                        pass1_modified_low[i] = 1

    # Pass 2: 2nd-ring JPEG halo cleanup next to Pass-1 thinned/cleared pixels
    dst2 = bytearray(dst)
    for y in range(h):
        row_off = y * w
        for x in range(w):
            i = row_off + x
            o = i * 4
            if dst[o + 3] < 200:
                continue
            has_p1_nb = (
                (x > 0 and pass1_modified_low[i - 1])
                or (x + 1 < w and pass1_modified_low[i + 1])
                or (y > 0 and pass1_modified_low[i - w])
                or (y + 1 < h and pass1_modified_low[i + w])
            )
            if not has_p1_nb:
                continue
            r, g, b = dst[o], dst[o + 1], dst[o + 2]
            mn = min(r, g, b)
            if mn < 182:
                continue
            lum = (r + g + b) / 3.0
            nb = darkest_neighbor(x, y)
            if nb is not None:
                fr, fg, fb, flum = nb
                if flum < 155 and lum > flum + 38 and r >= fr - 8 and g >= fg - 8 and b >= fb - 8:
                    a = max(0.12, min(1.0, (255.0 - lum) / max(1.0, 255.0 - flum)))
                    dst2[o] = fr
                    dst2[o + 1] = fg
                    dst2[o + 2] = fb
                    dst2[o + 3] = int(round(a * 255.0))

    for i in range(total):
        if dst2[i * 4 + 3] == 0:
            o = i * 4
            dst2[o] = 0
            dst2[o + 1] = 0
            dst2[o + 2] = 0

    return Image.frombytes("RGBA", (w, h), bytes(dst2))


def second_pass_cell_border_flood(rgba_cell):
    """Run border flood-fill on a sliced RGBA cell to clear any enclosed white pockets hitting the cut seam."""
    w, h = rgba_cell.size
    buf = bytearray(rgba_cell.tobytes())
    total = w * h
    bg = bytearray(total)
    q = deque()

    def seed(idx):
        if bg[idx]:
            return
        o = idx * 4
        if buf[o + 3] == 0:
            bg[idx] = 1
            q.append(idx)
        elif buf[o + 3] > 0 and is_bg_candidate(buf[o], buf[o + 1], buf[o + 2]):
            bg[idx] = 1
            q.append(idx)

    for x in range(w):
        seed(x)
        seed((h - 1) * w + x)
    for y in range(1, h - 1):
        seed(y * w)
        seed(y * w + (w - 1))

    while q:
        idx = q.popleft()
        x = idx % w
        y = idx // w
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                n = ny * w + nx
                if not bg[n]:
                    o = n * 4
                    if buf[o + 3] == 0 or is_bg_candidate(buf[o], buf[o + 1], buf[o + 2]):
                        bg[n] = 1
                        q.append(n)

    for idx in range(total):
        if bg[idx]:
            o = idx * 4
            buf[o] = 0
            buf[o + 1] = 0
            buf[o + 2] = 0
            buf[o + 3] = 0

    return Image.frombytes("RGBA", (w, h), bytes(buf))


def find_grid_cuts(rgba_sheet, cols, rows):
    """Adaptive valley grid slicing searching +-10% around nominal column/row splits."""
    w, h = rgba_sheet.size
    alpha = rgba_sheet.getchannel("A").tobytes()

    col_counts = [0] * w
    row_counts = [0] * h
    for y in range(h):
        row_off = y * w
        rc = 0
        for x in range(w):
            if alpha[row_off + x] > 32:
                col_counts[x] += 1
                rc += 1
        row_counts[y] = rc

    x_cuts = [0]
    margin_x = max(8, int(w * 0.10))
    for kx in range(1, cols):
        nom = round(kx * w / cols)
        lo = max(x_cuts[-1] + 20, nom - margin_x)
        hi = min(w - 20, nom + margin_x)
        best_x = min(range(lo, hi + 1), key=lambda x: (col_counts[x], abs(x - nom)))
        x_cuts.append(best_x)
    x_cuts.append(w)

    y_cuts = [0]
    margin_y = max(8, int(h * 0.10))
    for ky in range(1, rows):
        nom = round(ky * h / rows)
        lo = max(y_cuts[-1] + 20, nom - margin_y)
        hi = min(h - 20, nom + margin_y)
        best_y = min(range(lo, hi + 1), key=lambda y: (row_counts[y], abs(y - nom)))
        y_cuts.append(best_y)
    y_cuts.append(h)

    return x_cuts, y_cuts


def clean_cell_bbox(rgba_cell):
    """Strip isolated tiny edge specks (<= 8px near cut seam) and return tight alpha > 20 bbox."""
    w, h = rgba_cell.size
    buf = bytearray(rgba_cell.tobytes())
    alpha_mask = [buf[i * 4 + 3] > 20 for i in range(w * h)]
    visited = bytearray(w * h)

    for start in range(w * h):
        if not alpha_mask[start] or visited[start]:
            continue
        comp = []
        q = deque([start])
        visited[start] = 1
        near_edge = False
        while q:
            idx = q.popleft()
            comp.append(idx)
            x = idx % w
            y = idx // w
            if x <= 4 or x >= w - 5 or y <= 4 or y >= h - 5:
                near_edge = True
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < w and 0 <= ny < h:
                    n = ny * w + nx
                    if alpha_mask[n] and not visited[n]:
                        visited[n] = 1
                        q.append(n)
        if len(comp) <= 6 or (near_edge and len(comp) <= 16):
            for idx in comp:
                o = idx * 4
                buf[o] = 0
                buf[o + 1] = 0
                buf[o + 2] = 0
                buf[o + 3] = 0

    cleaned = Image.frombytes("RGBA", (w, h), bytes(buf))
    # Compute tight bbox on alpha > 20
    alpha_bytes = cleaned.getchannel("A").tobytes()
    min_x, min_y = w, h
    max_x, max_y = -1, -1
    for y in range(h):
        off = y * w
        for x in range(w):
            if alpha_bytes[off + x] > 20:
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y
    if max_x < min_x or max_y < min_y:
        return cleaned
    return cleaned.crop((min_x, min_y, max_x + 1, max_y + 1))


HEYI_MOLE_SPECS = {
    "idle":    ((214.0, 161.0, 3.6), (205.0, 163.0, 2.35)),
    "sleep":   ((211.0, 195.0, 3.8), (200.5, 194.5, 2.50)),
    "pat":     ((214.0, 166.5, 3.4), (205.0, 169.0, 2.25)),
    "buy":     ((206.0, 167.5, 3.8), (196.0, 170.5, 2.35)),
    "profit":  ((215.0, 141.0, 3.6), (203.0, 145.5, 2.35)),
    "close":   ((217.0, 160.0, 3.6), (209.0, 161.0, 2.35)),
    "comfort": ((204.0, 160.0, 3.6), (195.0, 160.5, 2.35)),
    "pout":    ((223.5, 157.5, 3.8), (207.0, 161.5, 2.25)),
    "alert":   ((113.0, 176.5, 3.8), (102.0, 177.5, 2.15)),
    "news":    (None,                (205.0, 167.5, 2.35)),
    "drag":    ((203.0, 155.0, 4.0), (189.0, 162.5, 2.35)),
    "peek":    ((325.0, 161.0, 3.8), (307.0, 173.0, 2.55)),
}


def apply_heyi_chin_mole(cell_rgba, action_name):
    """Remove He Yi's old off-center chin mole and paint her signature centered chin beauty mark."""
    spec = HEYI_MOLE_SPECS.get(action_name)
    if not spec:
        return cell_rgba

    old_spec, new_spec = spec
    w, h = cell_rgba.size
    buf = bytearray(cell_rgba.tobytes())

    # Step A: Erase off-center old mole by blending with local IDW warm skin samples
    if old_spec is not None:
        ox, oy, er = old_spec
        samples = []
        r_min = er + 0.5
        r_max = er + 3.2
        y0 = max(0, int(math.floor(oy - r_max)))
        y1 = min(h - 1, int(math.ceil(oy + r_max)))
        x0 = max(0, int(math.floor(ox - r_max)))
        x1 = min(w - 1, int(math.ceil(ox + r_max)))
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                d = math.hypot(x - ox, y - oy)
                if r_min <= d <= r_max:
                    o = (y * w + x) * 4
                    r, g, b, a = buf[o], buf[o + 1], buf[o + 2], buf[o + 3]
                    if a >= 220 and r >= 215 and g >= 185 and b >= 165 and r >= b + 8:
                        samples.append((x, y, r, g, b))

        if not samples:
            for y in range(max(0, y0 - 2), min(h, y1 + 3)):
                for x in range(max(0, x0 - 2), min(w, x1 + 3)):
                    d = math.hypot(x - ox, y - oy)
                    if er + 0.3 <= d <= er + 5.0:
                        o = (y * w + x) * 4
                        r, g, b, a = buf[o], buf[o + 1], buf[o + 2], buf[o + 3]
                        if a >= 220 and r >= 200 and g >= 170 and b >= 150 and r >= b + 6:
                            samples.append((x, y, r, g, b))

        if samples:
            ex0 = max(0, int(math.floor(ox - er)))
            ex1 = min(w - 1, int(math.ceil(ox + er)))
            ey0 = max(0, int(math.floor(oy - er)))
            ey1 = min(h - 1, int(math.ceil(oy + er)))
            solid_r = max(0.0, er - 1.0)
            for y in range(ey0, ey1 + 1):
                for x in range(ex0, ex1 + 1):
                    d = math.hypot(x - ox, y - oy)
                    if d > er:
                        continue
                    o = (y * w + x) * 4
                    a = buf[o + 3]
                    if a < 120:
                        continue
                    w_sum = 0.0
                    rs = gs = bs = 0.0
                    for sx, sy, sr, sg, sb in samples:
                        wgt = 1.0 / ((x - sx) ** 2 + (y - sy) ** 2 + 0.25)
                        w_sum += wgt
                        rs += sr * wgt
                        gs += sg * wgt
                        bs += sb * wgt
                    fill_r = rs / w_sum
                    fill_g = gs / w_sum
                    fill_b = bs / w_sum
                    skin_lum = (fill_r + fill_g + fill_b) / 3.0
                    cur_lum = (buf[o] + buf[o + 1] + buf[o + 2]) / 3.0
                    if cur_lum < skin_lum - 4.0:
                        if d <= solid_r:
                            blend = 1.0
                        else:
                            t = (d - solid_r) / max(1e-6, er - solid_r)
                            blend = 0.5 * (1.0 + math.cos(math.pi * t))
                        buf[o] = max(0, min(255, int(round(buf[o] * (1.0 - blend) + fill_r * blend))))
                        buf[o + 1] = max(0, min(255, int(round(buf[o + 1] * (1.0 - blend) + fill_g * blend))))
                        buf[o + 2] = max(0, min(255, int(round(buf[o + 2] * (1.0 - blend) + fill_b * blend))))

    # Step B: Paint signature centered chin beauty mark (#381c16 with soft warm rim)
    nx, ny, nr = new_spec
    core_r = nr * 0.62
    mx0 = max(0, int(math.floor(nx - nr - 1.0)))
    mx1 = min(w - 1, int(math.ceil(nx + nr + 1.0)))
    my0 = max(0, int(math.floor(ny - nr - 1.0)))
    my1 = min(h - 1, int(math.ceil(ny + nr + 1.0)))
    for y in range(my0, my1 + 1):
        for x in range(mx0, mx1 + 1):
            d = math.hypot(x - nx, y - ny)
            if d > nr + 0.8:
                continue
            o = (y * w + x) * 4
            if buf[o + 3] < 200:
                continue
            if d <= core_r:
                ma = 0.94
                tr, tg, tb = 56.0, 28.0, 22.0
            elif d <= nr:
                t = (d - core_r) / max(1e-6, nr - core_r)
                ma = 0.94 * 0.5 * (1.0 + math.cos(math.pi * t))
                tr, tg, tb = 56.0, 28.0, 22.0
            else:
                ma = 0.14 * max(0.0, 1.0 - (d - nr) / 0.8)
                tr, tg, tb = 138.0, 84.0, 72.0
            buf[o] = max(0, min(255, int(round(buf[o] * (1.0 - ma) + tr * ma))))
            buf[o + 1] = max(0, min(255, int(round(buf[o + 1] * (1.0 - ma) + tg * ma))))
            buf[o + 2] = max(0, min(255, int(round(buf[o + 2] * (1.0 - ma) + tb * ma))))

    return Image.frombytes("RGBA", (w, h), bytes(buf))


def pack_pose_into_cell(pose_rgba, skin_id, action_name):
    """Clean interior holes and white matte pre-downscale, then scale and align in a 384x384 cell."""
    cw, ch = pose_rgba.size
    scale = min(352.0 / cw, 344.0 / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))

    if action_name == "profit":
        x = (CELL_W - nw) // 2
        y = max(0, 356 - nh)
    elif action_name == "drag":
        x = (CELL_W - nw) // 2
        y = (CELL_H - nh) // 2
    elif action_name == "peek":
        x = max(0, CELL_W - nw - 2)
        y = max(0, 368 - nh)
    else:
        x = (CELL_W - nw) // 2
        y = max(0, 372 - nh)

    seeds = INTERIOR_HOLE_SEEDS.get((skin_id, action_name), [])
    cleaned_pose = remove_interior_holes(pose_rgba, seeds, x, y, scale, f"{skin_id}:{action_name}")
    cleaned_pose = defringe_white_matte(cleaned_pose)
    resized = cleaned_pose.resize((nw, nh), Image.Resampling.LANCZOS)

    cell = Image.new("RGBA", (CELL_W, CELL_H), (0, 0, 0, 0))
    cell.paste(resized, (x, y), resized)
    if skin_id == "heyi":
        cell = apply_heyi_chin_mole(cell, action_name)
    return cell


SKINS = [
    {
        "id": "cz",
        "name": "CZ",
        "description": "经典 4 手势黑白配色 Polo 衫、无框眼镜与小平头造型，币圈 Build 与 HODL 陪伴桌宠。",
        "idle_file": "cz_chibi_2head_concept_1795783523618.jpg",
        "sheet_a": {
            "file": "cz_chibi_sprite_sheet_3x2_v3_1795786967816.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "sleep": (0, 0),
                "pat": (1, 0),
                "buy": (2, 0),
                "profit": (0, 1),
                "close": (1, 1),
                "comfort": (2, 1),
            },
        },
        "sheet_b": {
            "file": "cz_chibi_sprite_sheet_3x2_final_1795785700673.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "pout": (0, 0),
                "alert": (1, 0),
                "news": (2, 0),
                "drag": (0, 1),
                "peek": (1, 1),
            },
            "flip_x": [],
        },
        "pose_overrides": {
            "drag": "cz_chibi_2head_dangling_1795804399619.jpg",
        },
        "bubbleTheme": {
            "stroke": "#2b2412",
            "fill": "#fffdf5",
            "text": "#1f1a0d",
            "accent": "#d9a216",
        },
        "phrases": {
            "idle": [
                "4！少看噪音，专心 Build。",
                "SAFU 第一，心态稳住，时间站在建造者这边。",
                "行情起起伏伏，但好产品一直在往前走。",
                "先喝口水，别被情绪带节奏。",
            ],
            "sleep": [
                "休整一下，醒来继续 BUIDL。",
                "服务器在跑，我先闭眼充个电……",
                "少盯五分钟盘，睡个安稳觉。",
            ],
            "pat": [
                "哈哈，感谢支持，一起继续 Build！",
                "眼镜都要被摸歪啦，心情不错。",
                "比个 4，收到你的鼓励了。",
            ],
            "buy": [
                "DCA 慢慢来，做自己看得懂的选择。",
                "4！拿稳节奏，别急着梭哈。",
                "看清基本面，长线比短线更重要。",
            ],
            "profit": [
                "SAFU 落袋！长期主义的好回报。",
                "漂亮的执行力！给自己鼓个掌。",
                "盈利了也别飘，安全意识始终放第一。",
            ],
            "close": [
                "这一段完美收官，按计划落袋整理。",
                "稳健收工，谢谢一直以来的信任。",
                "把本金和利润保护好，准备下一程。",
            ],
            "comfort": [
                "4！忽略 FUD，波动只是周期的一部分。",
                "回撤的时候先稳住心态，安全永远排第一。",
                "市场总有风雨，缓口气我们继续往前看。",
            ],
            "pout": [
                "喂，FUD 太多了啊，戳这么多次干嘛。",
                "4 个字提醒你：别戳眼镜框啦！",
                "再连击我可要举起大大的 4 号牌抗议咯。",
            ],
            "alert": [
                "收到紧急快讯！第一时间赶来通知你。",
                "注意安全与盘面异动，快来看这条消息！",
                "跑着送到的重要提醒，赶紧确认一下。",
            ],
            "news": [
                "行业新闻到啦，看看有什么新 Build 动向。",
                "读报时间：过滤掉 FUD，只看核心事实。",
                "这条资讯值得记下来慢慢看。",
            ],
            "drag": [
                "诶！轻点拎着领子，4 的手势差点散了！",
                "你要把我搬去哪个屏幕继续 Build？",
                "抓稳啦，眼镜差点滑下来！",
            ],
            "peek": [
                "偷偷瞄一眼，今天有没有专心看市场？",
                "暗中观察，记得开启二次验证保安全。",
                "就在角落陪着你，有事随时叫我。",
            ],
            "newsUrgent": [
                "重点快讯命中关键词！比 4 更重要的是风控与核实。",
                "紧急市场快讯已抵达，快查看一手原文！",
            ],
            "priceUp": [
                "目标价位触发！顺势而为，记得保护利润。",
                "行情拉升提醒！保持冷静，按你的计划执行。",
            ],
            "priceDown": [
                "价格回调提醒！4，忽略情绪噪音，控制好仓位。",
                "注意下探波动，先检查风险敞口。",
            ],
            "caReady": [
                "CA 合约数据已备好，上车前务必自己做 DYOR！",
                "合约风险与池子信息整理好啦，点击跳转查看详情。",
            ],
        },
    },
    {
        "id": "heyi",
        "name": "一姐",
        "description": "标志性红色无袖连衣裙、精致金表手链与干练黑长发，温暖又犀利的贴心首席客服。",
        "idle_file": "yihe_chibi_concept_final_1795783651575.jpg",
        "sheet_a": {
            "file": "yihe_chibi_sprites_3x2_v2_1795785606248.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "sleep": (0, 0),
                "pat": (1, 0),
                "buy": (2, 0),
                "profit": (0, 1),
                "close": (1, 1),
                "comfort": (2, 1),
            },
        },
        "sheet_b": {
            "file": "yihe_chibi_sprite_sheet_3x2_final_1795787067575.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "pout": (0, 0),
                "alert": (1, 0),
                "news": (2, 0),
                "drag": (0, 1),
                "peek": (1, 1),
            },
            "flip_x": [],
        },
        "bubbleTheme": {
            "stroke": "#8c1d2e",
            "fill": "#fff8f8",
            "text": "#3b1119",
            "accent": "#c8283e",
        },
        "phrases": {
            "idle": [
                "首席客服在线，今天有什么可以帮你的？",
                "市场热热闹闹，我们把细节做好最重要。",
                "用户第一，有问题随时喊我。",
                "喝杯咖啡保持好状态，稳步向前。",
            ],
            "sleep": [
                "先眯一小会儿，消息醒来马上回复……",
                "忙完这一波客服工单，补个美容觉。",
                "晚安模式短暂开启，陪伴不掉线。",
            ],
            "pat": [
                "谢谢喜欢～今天也要元气满满哦。",
                "呀，发型都要被摸乱啦，不过挺开心。",
                "收到你的好评，客服满意度 +100！",
            ],
            "buy": [
                "干脆利落！做好功课再果断出手。",
                "看好机会就定好规则，我在这里陪你盯紧。",
                "风控红线记心里，出击更有底气。",
            ],
            "profit": [
                "漂亮！恭喜拿下好收益，继续保持！",
                "开心时刻到，给自己来一点小奖励吧。",
                "落袋为安最踏实，状态超赞！",
            ],
            "close": [
                "工单处理完毕，这一程优雅收官。",
                "感谢陪伴，先喝口水放松一下吧。",
                "总结复盘一下，下一次会更顺手。",
            ],
            "comfort": [
                "先别着急，纸巾给你，我们一起复盘解决。",
                "遇到回撤很正常，照顾好心情和生活更重要。",
                "首席客服一直都在，慢慢缓口气再出发。",
            ],
            "pout": [
                "哼，一直在戳客服工单可是要排队加急的哦。",
                "口红和发型都要弄乱啦，先休息一下手嘛。",
                "收到你的抗议啦，不许再连续戳脸颊咯。",
            ],
            "alert": [
                "紧急通知送到！快来看看发生了什么。",
                "有最新公告与动向，我第一时间跑来告诉你！",
                "前排吃瓜预警，记得先看关键公告原文。",
            ],
            "news": [
                "热点快讯整理好啦，挑重点一起读一下。",
                "每日早报送达，市场风向尽在掌握。",
                "看看大家都在讨论什么新趋势吧。",
            ],
            "drag": [
                "诶！礼服裙要飞起来啦，轻拿轻放呀！",
                "要把首席客服搬去哪个角落值班？",
                "高跟鞋都要晃掉啦，快让我落地！",
            ],
            "peek": [
                "悄悄来看看你今天战绩如何～",
                "暗中观察中，记得别太熬夜盯盘哦。",
                "需要客服随时招呼，我就在旁边。",
            ],
            "newsUrgent": [
                "重要公告命中关注词！快点击查看详情。",
                "突发快讯！有新动态赶快第一时间过目。",
            ],
            "priceUp": [
                "目标价达成啦！这波操作漂亮！",
                "行情拉升提醒！记得分批止盈落袋更安心。",
            ],
            "priceDown": [
                "行情回调提醒！冷静应对，不要盲目情绪化。",
                "风浪来时先拿张纸巾擦擦汗，注意仓位安全。",
            ],
            "caReady": [
                "合约信息已帮你快速整理好，先查清安全再行动！",
                "这个 CA 的实时池子数据到啦，点击可跳转查看。",
            ],
        },
    },
    {
        "id": "musk",
        "name": "老马",
        "description": "标志性黑色 X 外套配牛仔裤，To the Moon 火箭、星舰与狗狗币梗王风格桌宠。",
        "idle_file": "elon_musk_chibi_concept_1795783390991.jpg",
        "sheet_a": {
            "file": "elon_musk_chibi_sprite_sheet_1795785382560.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "sleep": (0, 0),
                "pat": (1, 0),
                "buy": (2, 0),
                "profit": (0, 1),
                "close": (1, 1),
                "comfort": (2, 1),
            },
        },
        "sheet_b": {
            "file": "elon_musk_chibi_sprite_sheet_v3_1795788047272.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "pout": (0, 0),
                "alert": (1, 0),
                "news": (2, 0),
                "drag": (0, 1),
                "peek": (1, 1),
            },
            "flip_x": ["alert"],
        },
        "bubbleTheme": {
            "stroke": "#18202c",
            "fill": "#f9fbff",
            "text": "#111827",
            "accent": "#1d4ed8",
        },
        "phrases": {
            "idle": [
                "First principles thinking. 今天发哪个 Meme？",
                "To the Moon! 火箭燃料加满了吗？",
                "刚刷完 X 时间线，看看链上有什么硬核创新。",
                "Much desktop. Very companion. Wow.",
            ],
            "sleep": [
                "在工厂地板上小睡五分钟……",
                "火星时区到了休息时间，Zzz……",
                "星舰自动驾驶中，我先打个盹。",
            ],
            "pat": [
                "Haha, appreciate the good vibes!",
                "哈哈，感觉就像刚拿下一次完美发射回收。",
                "Nice one，再来点灵感发射！",
            ],
            "buy": [
                "To the Moon! 火箭点火准备升空！",
                "All systems nominal，直接上车看发射！",
                "Much hype! Let's go!",
            ],
            "profit": [
                "BOOM! 星舰成功入轨！彩带发射！",
                "To the Mars & Beyond！这波起飞太丝滑！",
                "Haha yes!! 收获满满的发射胜利！",
            ],
            "close": [
                "Booster caught smoothly. 本次任务完美着陆。",
                "收工脱帽致敬，下一轮测试见。",
                "任务日志归档完毕，准备下次发射。",
            ],
            "comfort": [
                "Even Starship exploded a few times before success.",
                "别慌，先用纸巾擦擦汗，迭代测试总会有波折。",
                "保持幽默感，只要不退场就能等来下一次成功发射。",
            ],
            "pout": [
                "Excuse me? X 账号限流都没这么点过我！",
                "别连击了，我在想下一个大更新呢，哼！",
                "Too many pings! 暂停一下让我喘口气。",
            ],
            "alert": [
                "BREAKING on X! 快来看看这条爆炸性动态！",
                "全速冲刺！这条突发情报太关键了！",
                "火箭级突发消息抵达，马上点击查看！",
            ],
            "news": [
                "刷一会儿 X 今日头条，全是重磅科技与行情。",
                "让我们用第一性原理读一读这份新闻。",
                "Meme 与公告齐飞，看看发生了什么新鲜事。",
            ],
            "drag": [
                "Whoa! 是谁启动了零重力拖拽模式？！",
                "我在漂浮了！要把 X 总部搬到哪块屏幕？",
                "别把我拽飞出地球大气层呀！",
            ],
            "peek": [
                "Just checking what you're building today...",
                "悄悄从 X 角落探头，盯盘别忘了喝水。",
                "Haha spotted me! 我在这边看火箭发射呢。",
            ],
            "newsUrgent": [
                "X 全网热议！你的关键词刚刚命中一条猛料！",
                "火箭级突发快讯！快看一眼这条重磅更新！",
            ],
            "priceUp": [
                "To the Moon!! 目标价已被火箭突破！",
                "价格起飞提醒！这曲线比星舰升空还猛！",
            ],
            "priceDown": [
                "Rapid Unscheduled Disassembly... 先拿张纸巾冷静看。",
                "回调预警！系好安全带，注意控制风险。",
            ],
            "caReady": [
                "CA 合约扫描完成，点击可直达池子详情！",
                "合约数据已经同步上来，注意防夹与安全核验。",
            ],
        },
    },
    {
        "id": "jensen",
        "name": "皮衣黄",
        "description": "标志性黑色机车皮衣配银发黑框眼镜，算力拉满、手举芯片与绿色显卡能量。",
        "idle_file": "jensen_huang_chibi_skin_1795783396237.jpg",
        "sheet_a": {
            "file": "jensen_huang_chibi_spritesheet_3x2_1795786848851.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "sleep": (0, 0),
                "pat": (1, 0),
                "buy": (2, 0),
                "profit": (0, 1),
                "close": (1, 1),
                "comfort": (2, 1),
            },
        },
        "sheet_b": {
            "file": "jensen_huang_chibi_sprite_sheet_3x2_1795787967324.jpg",
            "cols": 4,
            "rows": 2,
            "cells": {
                "pout": (0, 0),
                "alert": (1, 0),
                "news": (2, 0),
                "drag": (0, 1),
                "peek": (1, 1),
            },
            "flip_x": [],
        },
        "bubbleTheme": {
            "stroke": "#1d3d14",
            "fill": "#f8fff5",
            "text": "#14290f",
            "accent": "#5ea800",
        },
        "phrases": {
            "idle": [
                "The more you buy, the more you save!",
                "皮衣穿好，算力时刻在线为你待命。",
                "这桌面 GPU 加速效果，是不是丝滑多了？",
                "AI 与 Web3 交汇之处，算力就是生产力。",
            ],
            "sleep": [
                "进入低功耗待机模式，风扇停转一会儿……",
                "皮衣盖身上打个盹，算力先歇十分钟。",
                "机房恒温舒适，先闭眼休息下。",
            ],
            "pat": [
                "哈哈，摸摸我的经典小皮衣，质感不错吧？",
                "谢谢鼓励，今天算力状态直接拉满！",
                "眼镜有点滑啦，心情非常愉悦！",
            ],
            "buy": [
                "The more you buy, the more you save! 拉满显卡！",
                "高能算力加仓信号！看看这绿色芯片多亮眼。",
                "全新架构上线，稳稳布局未来趋势！",
            ],
            "profit": [
                "万亿市值级欢呼！！绿色能量爆发啦！",
                "性能翻倍，收益起飞！一起喝彩！",
                "彩带管够，今晚加一块最强算力卡！",
            ],
            "close": [
                "Keynote 圆满结束，谢谢大家的支持！",
                "这一轮计算顺利收官，稳健落袋。",
                "鞠躬谢幕，下一代芯片发布会见。",
            ],
            "comfort": [
                "GPU 温度高的时候也要散热，来张纸巾歇一会儿。",
                "哪怕训练曲线暂时波动，长期算力依然向上。",
                "先深呼吸降降温，稳住节奏最重要。",
            ],
            "pout": [
                "喂！一直戳可是会触发过热降频保护的！",
                "黑色皮衣都要被戳出褶子啦，轻一点！",
                "哼，我要把你的桌面算力先借去跑个模型了！",
            ],
            "alert": [
                "重磅发布会级突发快讯！全速赶来通知你！",
                "算力警报拉响！这条核心消息一定要看！",
                "绿色信号狂飙，快戳开最新资讯！",
            ],
            "news": [
                "今日 AI 与加密快讯报告，全是硬核干货。",
                "翻开科技金融小报，看看哪些赛道算力起飞。",
                "数据汇总好了，一起细看关键走势。",
            ],
            "drag": [
                "诶！别只拎皮衣领子啊，我要飞起来了！",
                "把我移去高刷新率显示器那一块好不好？",
                "脚下脱离机房地板啦，慢点降落！",
            ],
            "peek": [
                "暗中观察，你的电脑 GPU 温度还好吗？",
                "从机架边偷偷探个头，需要我提示就说一声。",
                "嘿，The more you watch, the more you know.",
            ],
            "newsUrgent": [
                "GPU 级紧急快讯！这条核心关键词值得立刻查看！",
                "突发算力级公告到达，第一时间已推送到你面前！",
            ],
            "priceUp": [
                "绿色大阳线拉满！The more you hold, the more you smile!",
                "价格目标顺利达成！算力与收益双双起飞！",
            ],
            "priceDown": [
                "市场出现散热回调！先递上纸巾，稳住呼吸再判断。",
                "注意波动降温，风控策略要时刻在线。",
            ],
            "caReady": [
                "CA 合约用 GPU 极速查好啦，细节就在上方气泡！",
                "池子与风控指标扫描完成，点击直接前往核实。",
            ],
        },
    },
    {
        "id": "trump",
        "name": "懂王",
        "description": "标志性金色大背头、深蓝西装与红色长领带，Make Desktop Great Again 总统桌宠。",
        "idle_file": "trump_chibi_concept_1795783392781.jpg",
        "sheet_a": {
            "file": "trump_chibi_spritesheet_1795786764339.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "sleep": (0, 0),
                "pat": (1, 0),
                "buy": (2, 0),
                "profit": (0, 1),
                "close": (1, 1),
                "comfort": (2, 1),
            },
        },
        "sheet_b": {
            "file": "trump_chibi_spritesheet_v3_1795788210962.jpg",
            "cols": 3,
            "rows": 2,
            "cells": {
                "pout": (0, 0),
                "alert": (1, 0),
                "news": (2, 0),
                "drag": (0, 1),
                "peek": (1, 1),
            },
            "flip_x": [],
        },
        "bubbleTheme": {
            "stroke": "#1f2e57",
            "fill": "#fffaf7",
            "text": "#18213d",
            "accent": "#c82333",
        },
        "phrases": {
            "idle": [
                "Make Your Desktop Great Again! 无人能比！",
                "Nobody knows desktop pets better than me.",
                "这是我见过最棒的屏幕角落，Tremendous!",
                "红领带打得笔直，随时准备处理重大行情。",
            ],
            "sleep": [
                "即便是我，也需要非常优质的午休……Zzz",
                "Sleepy 一下，醒来市场一定会 Huge!",
                "先眯五分钟，别叫醒总统先生。",
            ],
            "pat": [
                "Hey! 小心我非常完美的金色头发！不过感觉不错。",
                "Great pat! 大家都说我的造型是 10/10！",
                "谢谢支持，今天的支持率又暴涨了！",
            ],
            "buy": [
                "We're gonna win so much! 这笔机会太 Huge 了！",
                "竖起大拇指！Believe me，看准了就要果断！",
                "Tremendous setup! 史上最稳建仓姿势！",
            ],
            "profit": [
                "HUGE WIN!! 赢麻了！所有人都会为我们鼓掌！",
                "Fantastic profit! 这波彩带雨配得上今天的胜利！",
                "Too much winning! 收好战果，真是绝佳一笔！",
            ],
            "close": [
                "The Art of the Deal! 漂亮签字成交收工！",
                "优雅退场，这一单谈判非常成功。",
                "休息一下，下一份协议会更棒。",
            ],
            "comfort": [
                "Fake charts! 别被短期波动吓到，先用纸巾擦擦。",
                "就算现在有点震荡，很快就会反弹得无比 Huge！",
                "放轻松，我经历过比这更大的风浪，陪你顶住。",
            ],
            "pout": [
                "Excuse me? 你这是 Fake news 式的连环戳击！",
                "Stop! 再戳红领带我就要发表特别声明了，哼！",
                "Not fair! 给我一秒钟整理我骄傲的金发。",
            ],
            "alert": [
                "HUGE BREAKING NEWS! 所有人都得停下来看看这条！",
                "全速冲过来了！刚收到一条非常惊人的重磅新闻！",
                "警报拉响，这条动态比大选夜还刺激！",
            ],
            "news": [
                "让我们看看今天到底是不是 Fake News……哦，这条不错！",
                "总统简报送达，字字都是关键核心。",
                "慢慢读这份金融小报，我帮你圈好了重点。",
            ],
            "drag": [
                "Whoa!! 谁敢把我从桌面上拎起来？！",
                "我的金色背头被风吹乱了！请放到主位去！",
                "Unbelievable! 把总统先生安稳放下！",
            ],
            "peek": [
                "悄悄看看，谁在那里偷偷盯盘？",
                "Nobody peeks better than me. 就在边上看着你。",
                "有大动作记得告诉我，我一直都在。",
            ],
            "newsUrgent": [
                "TREMENDOUS BREAKING NEWS!! 刚刚命中你关注的重大关键词！",
                "全网最重磅的突发快讯送到，Believe me，快点开看！",
            ],
            "priceUp": [
                "TO THE SKY!! 涨得真是 Huge，无人能挡的目标达成！",
                "We're winning! 自选币种拉升提示，看看你的收益！",
            ],
            "priceDown": [
                "Terrible dip, 别慌张！拿好纸巾，控好仓位才是赢家。",
                "行情大幅回落提醒！稳住心态别跟风恐慌！",
            ],
            "caReady": [
                "史上最快 CA 合约报告已出炉，点击上方卡片直接查看！",
                "这个合约数据非常全面，先仔细看安全指标再决定。",
            ],
        },
    },
]


def draw_checkerboard(w, h, tile=16):
    img = Image.new("RGB", (w, h), (242, 242, 242))
    px = img.load()
    for y in range(h):
        ty = (y // tile) & 1
        for x in range(w):
            if ((x // tile) & 1) ^ ty:
                px[x, y] = (224, 224, 224)
    return img


def render_dark_qa_sheet(atlases_with_ids, out_path):
    """Render stacked 4x3 atlases on a #121010 dark background for crisp matte inspection."""
    header_h = 34
    pad_y = 14
    per_h = header_h + ATLAS_H + pad_y
    canvas = Image.new("RGB", (ATLAS_W, per_h * len(atlases_with_ids)), (18, 16, 16))
    draw = ImageDraw.Draw(canvas)

    for idx, (skin_id, _skin_name, atlas_rgba) in enumerate(atlases_with_ids):
        y0 = idx * per_h
        draw.rectangle([0, y0, ATLAS_W, y0 + header_h], fill=(38, 42, 54))
        draw.text((16, y0 + 10), f"SKIN: {skin_id}  1536x1152 RGBA 4x3 on #121010", fill=(255, 255, 255))

        dark_bg = Image.new("RGB", (ATLAS_W, ATLAS_H), (18, 16, 16))
        dark_bg.paste(atlas_rgba, (0, 0), atlas_rgba)
        canvas.paste(dark_bg, (0, y0 + header_h))

        cd = ImageDraw.Draw(canvas)
        for c_idx in range(1, ATLAS_COLS):
            lx = c_idx * CELL_W
            cd.line([(lx, y0 + header_h), (lx, y0 + header_h + ATLAS_H)], fill=(58, 60, 70), width=1)
        for r_idx in range(1, ATLAS_ROWS):
            ly = y0 + header_h + r_idx * CELL_H
            cd.line([(0, ly), (ATLAS_W, ly)], fill=(58, 60, 70), width=1)
        for act_i, act_name in enumerate(ACTION_ORDER):
            col = act_i % ATLAS_COLS
            row = act_i // ATLAS_COLS
            tx = col * CELL_W + 8
            ty = y0 + header_h + row * CELL_H + 6
            cd.text((tx, ty), f"{act_i:02d}:{act_name}", fill=(255, 220, 100))

    canvas.save(out_path, format="PNG")


def render_zoom_montage(atlases_with_ids, out_path):
    """Render zoomed 384x384 tiles on #121010 for key poses across all 5 characters."""
    atlas_map = {sid: atlas for sid, _, atlas in atlases_with_ids}
    targets = [
        ("musk", "idle"), ("heyi", "idle"), ("musk", "buy"), ("heyi", "alert"),
        ("heyi", "profit"), ("musk", "pat"), ("musk", "profit"), ("musk", "alert"),
        ("cz", "sleep"), ("cz", "buy"), ("cz", "profit"), ("cz", "comfort"),
        ("jensen", "idle"), ("jensen", "pat"), ("jensen", "profit"), ("jensen", "comfort"),
        ("trump", "alert"), ("heyi", "drag"), ("heyi", "peek"), ("cz", "pat"),
    ]
    cols = 4
    rows = (len(targets) + cols - 1) // cols
    canvas = Image.new("RGB", (cols * CELL_W, rows * CELL_H), (18, 16, 16))
    draw = ImageDraw.Draw(canvas)
    for k, (sid, act) in enumerate(targets):
        ai = ACTION_ORDER.index(act)
        sc, sr = ai % ATLAS_COLS, ai // ATLAS_COLS
        cell = atlas_map[sid].crop((sc * CELL_W, sr * CELL_H, (sc + 1) * CELL_W, (sr + 1) * CELL_H))
        gx, gy = (k % cols) * CELL_W, (k // cols) * CELL_H
        tile = Image.new("RGB", (CELL_W, CELL_H), (18, 16, 16))
        tile.paste(cell, (0, 0), cell)
        canvas.paste(tile, (gx, gy))
        draw.rectangle([gx, gy, gx + CELL_W - 1, gy + CELL_H - 1], outline=(58, 60, 70))
        draw.text((gx + 8, gy + 8), f"{sid} {ai:02d}:{act}", fill=(255, 220, 100))
    canvas.save(out_path, format="PNG")


def build_skin(spec):
    skin_dir = os.path.join(SKINS_DIR, spec["id"])
    os.makedirs(skin_dir, exist_ok=True)

    poses = {}

    # 1. Idle (single concept portrait -> exact cell 0)
    idle_src = Image.open(os.path.join(ART_BASE, spec["idle_file"])).convert("RGB")
    idle_rgba = remove_white_bg_floodfill(idle_src)
    poses["idle"] = clean_cell_bbox(idle_rgba)

    # 2. Sheet A & Sheet B
    for sheet_key in ("sheet_a", "sheet_b"):
        sheet_cfg = spec[sheet_key]
        sheet_src = Image.open(os.path.join(ART_BASE, sheet_cfg["file"])).convert("RGB")
        sheet_rgba = remove_white_bg_floodfill(sheet_src)
        x_cuts, y_cuts = find_grid_cuts(sheet_rgba, sheet_cfg["cols"], sheet_cfg["rows"])
        flips = set(sheet_cfg.get("flip_x", []))

        for act_name, (col, row) in sheet_cfg["cells"].items():
            box = (x_cuts[col], y_cuts[row], x_cuts[col + 1], y_cuts[row + 1])
            cell_rgba = sheet_rgba.crop(box)
            cell_rgba = second_pass_cell_border_flood(cell_rgba)
            pose = clean_cell_bbox(cell_rgba)
            if act_name in flips:
                pose = pose.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            poses[act_name] = pose

    # 2b. Single-pose high-res overrides
    for act_name, override_file in spec.get("pose_overrides", {}).items():
        src_path = override_file if os.path.isabs(override_file) else os.path.join(ART_BASE, override_file)
        ov_src = Image.open(src_path).convert("RGB")
        ov_rgba = remove_white_bg_floodfill(ov_src)
        poses[act_name] = clean_cell_bbox(ov_rgba)

    # 3. Pack 12 actions into 1536x1152 (4x3, 384x384 per cell)
    atlas = Image.new("RGBA", (ATLAS_W, ATLAS_H), (0, 0, 0, 0))
    for i, act_name in enumerate(ACTION_ORDER):
        col = i % ATLAS_COLS
        row = i // ATLAS_COLS
        packed_cell = pack_pose_into_cell(poses[act_name], spec["id"], act_name)
        atlas.paste(packed_cell, (col * CELL_W, row * CELL_H), packed_cell)

    atlas_path = os.path.join(skin_dir, "atlas.png")
    atlas.save(atlas_path, format="PNG", optimize=True)

    # 4. Copy click.wav & write skin.json
    shutil.copy2(DAFEIYU_WAV, os.path.join(skin_dir, "click.wav"))
    manifest = {
        "schemaVersion": 1,
        "id": spec["id"],
        "name": spec["name"],
        "author": "大肥鱼官方",
        "description": spec["description"],
        "renderer": "standard-atlas",
        "atlas": "atlas.png",
        "clickSound": "click.wav",
        "grid": {"cols": 4, "rows": 3},
        "bubbleTheme": spec["bubbleTheme"],
        "phrases": spec["phrases"],
    }
    manifest_path = os.path.join(skin_dir, "skin.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"Built skin '{spec['id']}' ({spec['name']}) -> {atlas_path}")
    return atlas


def main():
    built = []
    for spec in SKINS:
        atlas = build_skin(spec)
        built.append((spec["id"], spec["name"], atlas))

    render_dark_qa_sheet(built[:3], "/tmp/qa-dark-1.png")
    render_dark_qa_sheet(built[3:], "/tmp/qa-dark-2.png")
    render_zoom_montage(built, "/tmp/qa-zoom-fixed.png")
    print("Wrote /tmp/qa-dark-1.png, /tmp/qa-dark-2.png, and /tmp/qa-zoom-fixed.png")


if __name__ == "__main__":
    main()
