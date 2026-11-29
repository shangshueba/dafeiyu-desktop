#!/usr/bin/env python3
"""Render all 12 poses from atlas.png with a labeled 20px local X/Y grid for exact polygon & pivot measurement."""

import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ATLAS_PATH = os.path.join(ROOT, "assets", "skins", "dafeiyu", "atlas.png")
OUT_DIR = os.path.join(ROOT, "test-results", "rig-qa")

POSES = [
    ("idle", (42, 10, 301, 364)),
    ("sleep", (403, 72, 327, 302)),
    ("pat", (767, 12, 301, 362)),
    ("buy", (1129, 7, 303, 367)),
    ("profit", (32, 380, 329, 345)),
    ("close", (403, 380, 304, 349)),
    ("comfort", (766, 377, 292, 352)),
    ("pout", (1134, 374, 298, 355)),
    ("alert", (52, 730, 314, 344)),
    ("news", (402, 732, 307, 345)),
    ("drag", (762, 730, 313, 329)),
    ("peek", (1153, 734, 225, 343)),
]


def draw_grid_sheet(items, out_path):
    cols = 2
    rows = 3
    cell_w = 760
    cell_h = 820
    margin_x = 40
    margin_y = 48
    scale = 2

    canvas = Image.new("RGBA", (cols * cell_w, rows * cell_h), (245, 248, 253, 255))
    draw = ImageDraw.Draw(canvas)
    atlas = Image.open(ATLAS_PATH).convert("RGBA")

    for idx, (name, (sx, sy, w, h)) in enumerate(items):
        r = idx // cols
        c = idx % cols
        ox = c * cell_w + margin_x
        oy = r * cell_h + margin_y

        crop = atlas.crop((sx, sy, sx + w, sy + h))
        up = crop.resize((w * scale, h * scale), Image.Resampling.NEAREST)

        # Checker background behind pose so white frills and outline both show clearly
        for gy in range(0, h, 20):
            for gx in range(0, w, 20):
                gw = min(20, w - gx)
                gh = min(20, h - gy)
                bg = (232, 238, 248, 255) if ((gx // 20 + gy // 20) % 2 == 0) else (255, 255, 255, 255)
                draw.rectangle((ox + gx * scale, oy + gy * scale, ox + (gx + gw) * scale - 1, oy + (gy + gh) * scale - 1), fill=bg)

        canvas.paste(up, (ox, oy), up)

        draw.text((ox, oy - 24), f"{name}  rect=[{sx},{sy},{w},{h}]  (local 0..{w} x 0..{h})", fill=(20, 40, 80, 255))

        # 20px local coordinate grid lines & labels
        for gx in range(0, w + 1, 20):
            px = ox + gx * scale
            color = (220, 60, 80, 150) if gx % 40 == 0 else (100, 140, 210, 110)
            draw.line((px, oy, px, oy + h * scale), fill=color, width=1)
            if gx % 40 == 0:
                draw.text((px + 2, oy + 2), str(gx), fill=(190, 30, 60, 255))
                draw.text((px + 2, oy + h * scale - 12), str(gx), fill=(190, 30, 60, 255))
        for gy in range(0, h + 1, 20):
            py = oy + gy * scale
            color = (220, 60, 80, 150) if gy % 40 == 0 else (100, 140, 210, 110)
            draw.line((ox, py, ox + w * scale, py), fill=color, width=1)
            if gy % 40 == 0:
                draw.text((ox - 24, py - 5), str(gy), fill=(190, 30, 60, 255))

        draw.rectangle((ox, oy, ox + w * scale, oy + h * scale), outline=(40, 60, 100, 255), width=2)

    os.makedirs(OUT_DIR, exist_ok=True)
    canvas.save(out_path, "PNG")
    print(f"Saved {out_path}")


if __name__ == "__main__":
    draw_grid_sheet(POSES[:6], os.path.join(OUT_DIR, "atlas-grid-1.png"))
    draw_grid_sheet(POSES[6:], os.path.join(OUT_DIR, "atlas-grid-2.png"))
