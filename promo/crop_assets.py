#!/usr/bin/env python3
"""Crop crisp transparent pose sprites from skin atlases for promo poster."""
import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / 'promo' / 'assets'
OUT_DIR.mkdir(parents=True, exist_ok=True)


def tight_crop(img: Image.Image, pad: int = 8) -> Image.Image:
    bbox = img.getbbox()
    if not bbox:
        return img
    x0, y0, x1, y1 = bbox
    cropped = img.crop((x0, y0, x1, y1))
    canvas = Image.new('RGBA', (cropped.width + pad * 2, cropped.height + pad * 2), (0, 0, 0, 0))
    canvas.paste(cropped, (pad, pad), cropped)
    return canvas


def crop_grid_cell(atlas_path: Path, col: int, row: int, cols: int = 4, rows: int = 3) -> Image.Image:
    im = Image.open(atlas_path).convert('RGBA')
    cw = im.width // cols
    ch = im.height // rows
    cell = im.crop((col * cw, row * ch, (col + 1) * cw, (row + 1) * ch))
    return tight_crop(cell, pad=8)


def main():
    dafeiyu_skin = json.loads((ROOT / 'assets/skins/dafeiyu/skin.json').read_text(encoding='utf-8'))
    dafeiyu_atlas = Image.open(ROOT / 'assets/skins/dafeiyu/atlas.png').convert('RGBA')
    for pose in ('idle', 'pat', 'profit', 'comfort', 'news'):
        x, y, w, h = dafeiyu_skin['rig'][pose]['rect']
        cropped = tight_crop(dafeiyu_atlas.crop((x, y, x + w, y + h)), pad=8)
        cropped.save(OUT_DIR / f'dafeiyu-{pose}.png')

    grid_specs = [
        ('cz', 'idle', 0, 0),
        ('cz', 'profit', 0, 1),
        ('cz', 'alert', 0, 2),
        ('cz', 'news', 1, 2),
        ('heyi', 'idle', 0, 0),
        ('heyi', 'profit', 0, 1),
        ('heyi', 'comfort', 2, 1),
        ('heyi', 'alert', 0, 2),
        ('musk', 'buy', 3, 0),
        ('jensen', 'buy', 3, 0),
        ('trump', 'pat', 2, 0),
    ]
    for skin_id, pose, col, row in grid_specs:
        out = crop_grid_cell(ROOT / 'assets/skins' / skin_id / 'atlas.png', col, row)
        out.save(OUT_DIR / f'{skin_id}-{pose}.png')

    for p in sorted(OUT_DIR.glob('*.png')):
        im = Image.open(p)
        print(f'{p.name}: {im.size}')


if __name__ == '__main__':
    main()
