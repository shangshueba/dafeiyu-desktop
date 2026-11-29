#!/usr/bin/env python3
"""Generate crisp macOS/Windows app icons, Retina UI icons, and minimalist tray template icons."""

import math
import os
import subprocess
import tempfile
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_PORTRAIT = os.environ.get(
    "DAFEIYU_SOURCE_PORTRAIT",
    os.path.join(ROOT, "assets", "icons", "whale-512.png"),
)
ICONS_DIR = os.path.join(ROOT, "assets", "icons")
QA_DIR = os.path.join(ROOT, "test-results", "icons-qa")


def make_squircle_mask(size: int, box: tuple[int, int, int, int], power: float = 4.6) -> Image.Image:
    """Create an anti-aliased Apple-style superellipse mask inside 1024x1024 via 2x supersampling."""
    ss = 2
    w = size * ss
    x0, y0, x1, y1 = [v * ss for v in box]
    cx = (x0 + x1) / 2.0
    cy = (y0 + y1) / 2.0
    rx = (x1 - x0) / 2.0
    ry = (y1 - y0) / 2.0

    mask = Image.new("L", (w, w), 0)
    px = mask.load()
    for py in range(y0 - 2, y1 + 3):
        dy = abs((py - cy) / ry)
        if dy > 1.02:
            continue
        dy_p = dy ** power
        if dy_p <= 1.0:
            max_dx = (1.0 - dy_p) ** (1.0 / power)
            left = max(0, int(math.floor(cx - max_dx * rx)))
            right = min(w - 1, int(math.ceil(cx + max_dx * rx)))
            for x in range(left, right + 1):
                dx = abs((x - cx) / rx)
                val = dx ** power + dy_p
                if val <= 0.985:
                    px[x, py] = 255
                elif val < 1.015:
                    px[x, py] = int(max(0, min(255, (1.015 - val) / 0.03 * 255)))
    return mask.resize((size, size), Image.Resampling.LANCZOS)


def build_mac_app_icon(portrait: Image.Image) -> Image.Image:
    size = 1024
    box = (100, 100, 924, 924)  # Apple HIG 824x824 icon grid inside 1024x1024
    mask = make_squircle_mask(size, box)

    # Soft macOS icon drop shadow
    shadow_alpha = mask.point(lambda a: int(a * 0.22))
    shadow = Image.new("RGBA", (size, size), (18, 34, 68, 0))
    shadow.putalpha(shadow_alpha)
    shadow_offset = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow_offset.paste(shadow, (0, 16))
    shadow_offset = shadow_offset.filter(ImageFilter.GaussianBlur(20))

    # Pure white squircle plate
    plate = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    plate.putalpha(mask)

    # Scale portrait to fill width cleanly & sink bottom 10px past y=924 so shoulders/hair meet bottom edge seamlessly
    target_w = 836
    target_h = 836
    scaled = portrait.resize((target_w, target_h), Image.Resampling.LANCZOS)
    px = (size - target_w) // 2
    py = 924 - target_h + 10  # top at y=98 (ahoge comfortably inside), bottom at y=934 (clipped cleanly at y=924)

    char_layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    char_layer.paste(scaled, (px, py), scaled)

    # Clip character to squircle mask
    clipped_char = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    clipped_char.paste(char_layer, (0, 0), mask)

    composed = Image.alpha_composite(shadow_offset, plate)
    composed = Image.alpha_composite(composed, clipped_char)

    # Hairline subtle border around white edge for light wallpapers
    edge = mask.filter(ImageFilter.FIND_EDGES)
    border = Image.new("RGBA", (size, size), (32, 54, 98, 0))
    border.putalpha(edge.point(lambda a: int(a * 0.09)))
    composed = Image.alpha_composite(composed, border)
    return composed


def cubic_bezier(p0, p1, p2, p3, steps=48):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def draw_thick_curve(draw: ImageDraw.ImageDraw, pts: list[tuple[float, float]], radius: float, fill: int = 255):
    for cx_p, cy_p in pts:
        draw.ellipse((cx_p - radius, cy_p - radius, cx_p + radius, cy_p + radius), fill=fill)


def build_tray_template_master(canvas_size: int = 432) -> Image.Image:
    """
    Minimalist monochrome macOS menu bar template icon simplified directly from the desktop app icon
    (chibi Dafeiyu girl silhouette: sweeping ahoge, cute hair bangs, downward pointed whale-fin ears,
    slender jawline contour, and signature flat-lidded moé eyes with glint).
    Pure black (#000000) on transparent background so macOS renders crisp dark/light adaptive glyph.
    """
    ss = 2
    sz = canvas_size * ss
    s = sz / 100.0

    alpha = Image.new("L", (sz, sz), 0)
    adraw = ImageDraw.Draw(alpha)

    # 1. Hair dome + downward-tilted pointed whale-fin ears + framing side locks
    hair_pts = []
    # Top hair crown left -> right
    hair_pts += cubic_bezier((50, 21), (72, 21), (81, 32), (82, 48))
    # Right whale-fin ear sloping downward-outward like app-icon-mac-256.png
    hair_pts += cubic_bezier((82, 48), (90, 52), (96, 61), (96, 68))
    hair_pts += cubic_bezier((96, 68), (91, 71), (84, 70), (80, 68))
    # Right side lock hugging lower cheek gently
    hair_pts += cubic_bezier((80, 68), (82, 77), (80, 84), (73, 85))
    hair_pts += cubic_bezier((73, 85), (71, 77), (73, 66), (73, 55))
    # Right forehead -> sharp center bang V-lock -> left forehead
    hair_pts += cubic_bezier((73, 55), (66, 46), (57, 45), (53, 49))
    hair_pts += cubic_bezier((53, 49), (51, 54), (49.5, 57.5), (49.5, 57.5))
    hair_pts += cubic_bezier((49.5, 57.5), (49, 54), (47, 49), (46.5, 49))
    hair_pts += cubic_bezier((46.5, 49), (42, 45), (33, 46), (27, 55))
    # Left side lock framing cheek gently
    hair_pts += cubic_bezier((27, 55), (27, 66), (29, 77), (27, 85))
    hair_pts += cubic_bezier((27, 85), (20, 84), (18, 77), (20, 68))
    # Left whale-fin ear sloping downward-outward
    hair_pts += cubic_bezier((20, 68), (16, 70), (9, 71), (4, 68))
    hair_pts += cubic_bezier((4, 68), (4, 61), (10, 52), (18, 48))
    # Back up to crown
    hair_pts += cubic_bezier((18, 48), (19, 32), (28, 21), (50, 21))
    adraw.polygon([(x * s, y * s) for x, y in hair_pts], fill=255)

    # 2. Iconic sweeping curved ahoge sprouting from top crown
    ahoge_pts = []
    ahoge_pts += cubic_bezier((53, 22), (51, 9), (37, 4), (24, 15))
    ahoge_pts += cubic_bezier((24, 15), (36, 11), (45, 14), (47, 23))
    adraw.polygon([(x * s, y * s) for x, y in ahoge_pts], fill=255)

    # 3. Delicate open chibi jawline stroke (slender 4.2-unit contour, NOT a thick block!)
    jaw_pts = []
    jaw_pts += cubic_bezier((24, 74), (28, 86), (40, 88.5), (50, 88.5), steps=36)
    jaw_pts += cubic_bezier((50, 88.5), (60, 88.5), (72, 86), (76, 74), steps=36)
    draw_thick_curve(adraw, [(x * s, y * s) for x, y in jaw_pts], radius=2.1 * s, fill=255)

    # 4. Cute flat-lidded moé anime eyes (deadpan horizontal top lid + round bottom eye + glint)
    for cx in (38.0, 62.0):
        top_y = 61.5
        bot_y = 74.5
        half_w = 5.6
        eye_pts = []
        # Flat slightly relaxed horizontal top lash bar
        eye_pts.append(((cx - half_w - 1.1) * s, top_y * s))
        eye_pts.append(((cx + half_w + 1.1) * s, top_y * s))
        eye_pts.append(((cx + half_w + 0.7) * s, (top_y + 2.0) * s))
        for px, py in cubic_bezier(
            (cx + half_w, top_y + 2.0),
            (cx + half_w, bot_y - 0.8),
            (cx + half_w * 0.55, bot_y),
            (cx, bot_y),
            steps=24,
        ):
            eye_pts.append((px * s, py * s))
        for px, py in cubic_bezier(
            (cx, bot_y),
            (cx - half_w * 0.55, bot_y),
            (cx - half_w, bot_y - 0.8),
            (cx - half_w, top_y + 2.0),
            steps=24,
        ):
            eye_pts.append((px * s, py * s))
        eye_pts.append(((cx - half_w - 0.7) * s, (top_y + 2.0) * s))
        adraw.polygon(eye_pts, fill=255)

        # Crisp white specular catchlight inside upper-left of each iris (legible at @2x 40px)
        hx, hy, hr = (cx - 1.8) * s, (top_y + 5.0) * s, 1.85 * s
        adraw.ellipse((hx - hr, hy - hr, hx + hr, hy + hr), fill=0)

    alpha_down = alpha.resize((canvas_size, canvas_size), Image.Resampling.LANCZOS)
    img = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 255))
    img.putalpha(alpha_down)
    return img


def build_icns(mac_1024: Image.Image, out_icns: str):
    with tempfile.TemporaryDirectory() as tmp:
        iconset = os.path.join(tmp, "AppIcon.iconset")
        os.makedirs(iconset, exist_ok=True)
        specs = [
            ("icon_16x16.png", 16),
            ("icon_16x16@2x.png", 32),
            ("icon_32x32.png", 32),
            ("icon_32x32@2x.png", 64),
            ("icon_128x128.png", 128),
            ("icon_128x128@2x.png", 256),
            ("icon_256x256.png", 256),
            ("icon_256x256@2x.png", 512),
            ("icon_512x512.png", 512),
            ("icon_512x512@2x.png", 1024),
        ]
        for fname, sz in specs:
            resized = mac_1024 if sz == 1024 else mac_1024.resize((sz, sz), Image.Resampling.LANCZOS)
            resized.save(os.path.join(iconset, fname), "PNG")
        subprocess.run(["iconutil", "-c", "icns", iconset, "-o", out_icns], check=True)


def main():
    os.makedirs(ICONS_DIR, exist_ok=True)
    os.makedirs(QA_DIR, exist_ok=True)

    portrait = Image.open(SOURCE_PORTRAIT).convert("RGBA")

    # Inspect bottom row coverage of portrait
    bottom_alpha = [portrait.getpixel((x, portrait.height - 2))[3] for x in range(0, portrait.width, 10)]
    non_zero_cols = sum(1 for a in bottom_alpha if a > 20)
    print(f"Portrait bottom coverage: {non_zero_cols}/{len(bottom_alpha)} samples opaque")

    # 1. macOS App Icon (pure white squircle + seamless bottom flush)
    mac_1024 = build_mac_app_icon(portrait)
    mac_1024.save(os.path.join(ICONS_DIR, "app-icon-mac-1024.png"), "PNG")
    mac_1024.resize((256, 256), Image.Resampling.LANCZOS).save(os.path.join(ICONS_DIR, "app-icon-mac-256.png"), "PNG")
    build_icns(mac_1024, os.path.join(ICONS_DIR, "app-icon-mac.icns"))

    # 2. Windows App Icon (pure transparent, no background box)
    win_512 = portrait.resize((512, 512), Image.Resampling.LANCZOS)
    win_512.save(os.path.join(ICONS_DIR, "app-icon-win.png"), "PNG")
    win_512.save(
        os.path.join(ICONS_DIR, "app-icon-win.ico"),
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    # 3. Crisp Retina internal icon (256x256 transparent)
    portrait.resize((256, 256), Image.Resampling.LANCZOS).save(os.path.join(ICONS_DIR, "whale-crisp-256.png"), "PNG")

    # 4. Minimalist macOS menu bar template icon (@1x 20px, @2x 40px, @3x 60px)
    tray_master = build_tray_template_master(432)
    for suffix, sz in [("", 20), ("@2x", 40), ("@3x", 60)]:
        tray_master.resize((sz, sz), Image.Resampling.LANCZOS).save(
            os.path.join(ICONS_DIR, f"trayTemplate{suffix}.png"), "PNG"
        )

    # 5. QA Preview Sheet
    sheet = Image.new("RGBA", (960, 420), (242, 246, 252, 255))
    # Left: macOS icon on dark test patch
    dark_bg = Image.new("RGBA", (280, 280), (24, 34, 56, 255))
    dark_bg.paste(mac_1024.resize((240, 240), Image.Resampling.LANCZOS), (20, 20), mac_1024.resize((240, 240), Image.Resampling.LANCZOS))
    sheet.paste(dark_bg, (24, 24))

    # Middle: Windows transparent icon on mid-tone desktop patch
    win_bg = Image.new("RGBA", (280, 280), (62, 110, 178, 255))
    w220 = win_512.resize((220, 220), Image.Resampling.LANCZOS)
    win_bg.paste(w220, (30, 30), w220)
    sheet.paste(win_bg, (328, 24))

    # Right Top: Dark/blue macOS menu bar preview (white glyph @2x 40px & @1x 20px)
    bar = Image.new("RGBA", (300, 56), (14, 72, 148, 255))
    t40 = Image.open(os.path.join(ICONS_DIR, "trayTemplate@2x.png")).convert("RGBA")
    t_white = Image.new("RGBA", t40.size, (255, 255, 255, 255))
    t_white.putalpha(t40.getchannel("A"))
    bar.paste(t_white, (26, 8), t_white)
    t20 = Image.open(os.path.join(ICONS_DIR, "trayTemplate.png")).convert("RGBA")
    t20_white = Image.new("RGBA", t20.size, (255, 255, 255, 255))
    t20_white.putalpha(t20.getchannel("A"))
    bar.paste(t20_white, (94, 18), t20_white)
    sheet.paste(bar, (632, 24))

    # Right Mid: Light macOS menu bar preview (black glyph @2x 40px & @1x 20px)
    bar_light = Image.new("RGBA", (300, 56), (235, 240, 248, 255))
    bar_light.paste(t40, (26, 8), t40)
    bar_light.paste(t20, (94, 18), t20)
    sheet.paste(bar_light, (632, 92))

    # Magnified 180px tray icon on dark blue square + light square
    tray_zoom = Image.new("RGBA", (144, 144), (18, 52, 118, 255))
    tz = tray_master.resize((116, 116), Image.Resampling.LANCZOS)
    tz_white = Image.new("RGBA", tz.size, (255, 255, 255, 255))
    tz_white.putalpha(tz.getchannel("A"))
    tray_zoom.paste(tz_white, (14, 14), tz_white)
    sheet.paste(tray_zoom, (632, 162))

    tray_zoom_l = Image.new("RGBA", (144, 144), (240, 244, 250, 255))
    tray_zoom_l.paste(tz, (14, 14), tz)
    sheet.paste(tray_zoom_l, (788, 162))

    sheet.save(os.path.join(QA_DIR, "icon-preview.png"), "PNG")
    print("Icons built successfully!")


if __name__ == "__main__":
    main()
