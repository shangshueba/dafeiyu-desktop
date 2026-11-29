#!/usr/bin/env python3
"""Extract the 12 individual static poses from atlas.png onto 512x512 transparent reference canvases."""

import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ATLAS_PATH = os.path.join(ROOT, "assets", "skins", "dafeiyu", "atlas.png")
OUT_DIR = os.path.join(ROOT, "test-results", "cel-work", "refs")

POSES = [
    ("idle",    (42, 10, 301, 364)),
    ("sleep",   (403, 72, 327, 302)),
    ("pat",     (767, 12, 301, 362)),
    ("buy",     (1129, 7, 303, 367)),
    ("profit",  (32, 380, 329, 345)),
    ("close",   (403, 380, 304, 349)),
    ("comfort", (766, 377, 292, 352)),
    ("pout",    (1134, 374, 298, 355)),
    ("alert",   (52, 730, 314, 344)),
    ("news",    (402, 732, 307, 345)),
    ("drag",    (762, 730, 313, 329)),
    ("peek",    (1153, 734, 225, 343)),
]


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    atlas = Image.open(ATLAS_PATH).convert("RGBA")
    for name, (x, y, w, h) in POSES:
        crop = atlas.crop((x, y, x + w, y + h))
        canvas = Image.new("RGBA", (512, 512), (255, 255, 255, 0))
        scale = min(430 / w, 430 / h)
        nw, nh = round(w * scale), round(h * scale)
        resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)
        ox = (512 - nw) // 2
        oy = 468 - nh if name not in ("sleep", "drag") else (512 - nh) // 2
        canvas.paste(resized, (ox, oy), resized)
        canvas.save(os.path.join(OUT_DIR, f"{name}.png"), "PNG")
    print(f"Extracted {len(POSES)} reference pose PNGs into {OUT_DIR}")


if __name__ == "__main__":
    main()
