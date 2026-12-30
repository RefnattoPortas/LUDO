"""Generate branded Android launcher icons and splash screens for Ludo Online.

Requires Pillow (pip install pillow). Run from the repository root:
    python scripts/generate-android-assets.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android" / "app" / "src" / "main" / "res"

BG = (11, 18, 32)          # #0B1220
BG_2 = (17, 26, 46)        # #111A2E
RED = (185, 28, 28)
RED_L = (242, 122, 122)
BLUE = (47, 128, 237)
BLUE_L = (142, 197, 255)
YELLOW = (242, 183, 5)
YELLOW_L = (255, 226, 122)
GREEN = (47, 168, 79)
GREEN_L = (140, 232, 156)
WHITE = (248, 250, 252)
GOLD = (255, 214, 59)


def font(size, bold=True):
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
    ]
    for c in candidates:
        if Path(c).exists():
            return ImageFont.truetype(c, size)
    return ImageFont.load_default()


def draw_board_core(size, with_bg=False, rounded=False):
    """Square logo artwork: glossy Ludo board diamond + four pawns + die."""
    S = size * 4
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if with_bg:
        r = int(S * 0.22) if rounded else 0
        if r:
            d.rounded_rectangle((0, 0, S, S), radius=r, fill=BG)
        else:
            d.rectangle((0, 0, S, S), fill=BG)
        # subtle vignette / inner glow
        glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        gd.ellipse((S * 0.04, S * 0.02, S * 0.96, S * 0.94), fill=(125, 211, 252, 38))
        glow = glow.filter(ImageFilter.GaussianBlur(S * 0.08))
        img.alpha_composite(glow)
        d = ImageDraw.Draw(img)

    # board plate
    pad = S * 0.19
    plate = (pad, pad, S - pad, S - pad)
    d.rounded_rectangle((pad - S * 0.018, pad - S * 0.018, S - pad + S * 0.018, S - pad + S * 0.018),
                        radius=S * 0.11, fill=(125, 211, 252, 90))
    d.rounded_rectangle(plate, radius=S * 0.095, fill=BG_2)
    # 3x3-ish quadrants
    q = (plate[2] - plate[0])
    x0, y0 = plate[0], plate[1]
    cell = q / 3
    homes = [
        (x0, y0, BLUE, 0, 0),                   # top-left blue
        (x0 + cell * 2, y0, YELLOW, 2, 0),      # top-right yellow
        (x0, y0 + cell * 2, RED, 0, 2),         # bottom-left red
        (x0 + cell * 2, y0 + cell * 2, GREEN, 2, 2),
    ]
    inner = S * 0.022
    for hx, hy, col, cx, cy in homes:
        ax, ay = hx + inner, hy + inner
        bx, by = hx + cell - inner, hy + cell - inner
        d.rounded_rectangle((ax, ay, bx, by), radius=S * 0.035, fill=col)
        # home circles
        cx0 = ax + (bx - ax) * 0.27
        cx1 = ax + (bx - ax) * 0.73
        cy0 = ay + (by - ay) * 0.27
        cy1 = ay + (by - ay) * 0.73
        for px in (cx0, cx1):
            for py in (cy0, cy1):
                rr = (bx - ax) * 0.13
                d.ellipse((px - rr, py - rr, px + rr, py + rr), fill=BG)

    # center white square + diamond of colored triangles
    cx = cy = S / 2
    cr = q * 0.175
    d.rounded_rectangle((cx - cr - S * 0.018, cy - cr - S * 0.018, cx + cr + S * 0.018, cy + cr + S * 0.018),
                        radius=S * 0.025, fill=BG)
    d.rounded_rectangle((cx - cr, cy - cr, cx + cr, cy + cr), radius=S * 0.015, fill=WHITE)
    d.polygon([(cx, cy - cr), (cx - cr, cy), (cx, cy)], fill=BLUE)
    d.polygon([(cx, cy - cr), (cx + cr, cy), (cx, cy)], fill=YELLOW)
    d.polygon([(cx, cy + cr), (cx - cr, cy), (cx, cy)], fill=RED)
    d.polygon([(cx, cy + cr), (cx + cr, cy), (cx, cy)], fill=GREEN)

    # glossy pawn in the center
    def pawn(px, py, scale, base, light, dark):
        pr = S * 0.052 * scale
        # shadow
        d.ellipse((px - pr * 1.15, py + pr * 0.72, px + pr * 1.15, py + pr * 1.06), fill=(0, 0, 0, 110))
        # outline
        d.ellipse((px - pr * 1.12, py + pr * 0.5, px + pr * 1.12, py + pr * 1.0), fill=(0, 0, 0))
        d.polygon([(px - pr * 0.96, py + pr * 0.82), (px - pr * 0.48, py - pr * 0.5),
                   (px + pr * 0.48, py - pr * 0.5), (px + pr * 0.96, py + pr * 0.82)], fill=(0, 0, 0))
        d.ellipse((px - pr * 0.93, py - pr * 0.4, px + pr * 0.93, py + pr * 0.38), fill=(0, 0, 0))
        # body
        d.ellipse((px - pr * 0.88, py + pr * 0.56, px + pr * 0.88, py + pr * 0.9), fill=dark)
        d.polygon([(px - pr * 0.72, py + pr * 0.74), (px - pr * 0.37, py - pr * 0.36),
                   (px + pr * 0.37, py - pr * 0.36), (px + pr * 0.72, py + pr * 0.74)], fill=base)
        d.ellipse((px - pr * 0.68, py - pr * 0.38, px + pr * 0.68, py + pr * 0.32), fill=base)
        d.ellipse((px - pr * 0.08, py - pr * 0.34, px + pr * 0.5, py + pr * 0.28), fill=dark)
        d.ellipse((px - pr * 0.48, py - pr * 0.27, px + pr * 0.12, py + pr * 0.2), fill=base)
        # highlight
        d.ellipse((px - pr * 0.43, py - pr * 0.3, px - pr * 0.04, py + pr * 0.02), fill=light + (220,))
        d.ellipse((px - pr * 0.38, py - pr * 0.26, px - pr * 0.18, py - pr * 0.07), fill=(255, 255, 255, 220))

    # four pawns around center die
    off = q * 0.27
    ps = S * 0.00205
    pawn(cx - off, cy - off, ps, BLUE, BLUE_L, (18, 58, 115))
    pawn(cx + off, cy - off, ps, YELLOW, YELLOW_L, (122, 82, 0))
    pawn(cx - off, cy + off, ps, RED, RED_L, (92, 15, 18))
    pawn(cx + off, cy + off, ps, GREEN, GREEN_L, (20, 83, 45))

    # central die
    ds = cr * 0.42
    d.rounded_rectangle((cx - ds, cy - ds, cx + ds, cy + ds), radius=ds * 0.26, fill=(0, 0, 0, 90))
    d.rounded_rectangle((cx - ds, cy - ds, cx + ds, cy + ds), radius=ds * 0.24, fill=WHITE)
    pip = ds * 0.17
    for dx, dy in [(-0.42, -0.42), (0.42, -0.42), (0, 0), (-0.42, 0.42), (0.42, 0.42)]:
        d.ellipse((cx + dx * ds - pip, cy + dy * ds - pip, cx + dx * ds + pip, cy + dy * ds + pip), fill=(15, 23, 42))

    out = img.resize((size, size), Image.LANCZOS)
    return out


def draw_splash(w, h):
    # scale artwork based on the smaller side
    img = Image.new("RGB", (w, h), BG)
    d = ImageDraw.Draw(img)
    # vertical gradient
    for y in range(h):
        t = y / max(1, h - 1)
        col = tuple(int(BG[i] + (BG_2[i] - BG[i]) * t) for i in range(3))
        d.line((0, y, w, y), fill=col)
    # ambient glow
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((w * 0.08, h * 0.1, w * 0.92, h * 0.78), fill=(125, 211, 252, 30))
    glow = glow.filter(ImageFilter.GaussianBlur(min(w, h) * 0.09))
    img.paste(Image.alpha_composite(img.convert("RGBA"), glow).convert("RGB"))

    base = min(w, h)
    core = draw_board_core(int(base * 0.42), with_bg=False)
    px = (w - core.width) // 2
    py = int(h * 0.5 - core.height * 0.68)
    img.paste(core, (px, py), core)

    d = ImageDraw.Draw(img)
    title_size = int(base * 0.115)
    f_title = font(title_size, True)
    title = "LUDO ONLINE"
    box = d.textbbox((0, 0), title, font=f_title)
    tw = box[2] - box[0]
    tx = (w - tw) // 2 - box[0]
    ty = py + core.height + int(base * 0.045)
    d.text((tx + max(2, base // 220), ty + max(3, base // 180)), title, font=f_title, fill=(0, 0, 0))
    d.text((tx, ty), title, font=f_title, fill=WHITE)

    sub_size = int(base * 0.036)
    f_sub = font(sub_size, False)
    sub = "Jogue em qualquer lugar"
    sb = d.textbbox((0, 0), sub, font=f_sub)
    sw = sb[2] - sb[0]
    sy = ty + (box[3] - box[1]) + int(base * 0.04)
    d.text(((w - sw) // 2, sy), sub, font=f_sub, fill=(148, 163, 184))
    return img


# --- launcher icons -------------------------------------------------------
mipmaps = {
    "mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192
}
for dens, sz in mipmaps.items():
    folder = RES / f"mipmap-{dens}"
    folder.mkdir(parents=True, exist_ok=True)
    legacy = draw_board_core(sz, with_bg=True, rounded=False)
    legacy.save(folder / "ic_launcher.png")
    # circular round icon
    round_icon = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    mask = Image.new("L", (sz, sz), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, sz - 1, sz - 1), fill=255)
    inner = draw_board_core(sz, with_bg=True, rounded=False)
    round_icon.paste(inner, (0, 0), mask)
    round_icon.save(folder / "ic_launcher_round.png")

    # adaptive foreground: 108dp canvas, safe zone center ~66dp
    fg_size = int(round(sz * 108 / 48))
    fg = Image.new("RGBA", (fg_size, fg_size), (0, 0, 0, 0))
    art = draw_board_core(int(fg_size * 0.68), with_bg=False)
    fg.alpha_composite(art, ((fg_size - art.width) // 2, (fg_size - art.height) // 2))
    fg.save(folder / "ic_launcher_foreground.png")

# adaptive background color
bg_color_xml = RES / "values" / "ic_launcher_background.xml"
bg_color_xml.write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
    '    <color name="ic_launcher_background">#0B1220</color>\n'
    '</resources>\n', encoding="utf-8"
)

# --- splash screens -------------------------------------------------------
splash_sizes = {
    ("drawable", None): (480, 320),
    ("drawable-land-mdpi", None): (480, 320),
    ("drawable-land-hdpi", None): (800, 480),
    ("drawable-land-xhdpi", None): (1280, 720),
    ("drawable-land-xxhdpi", None): (1600, 960),
    ("drawable-land-xxxhdpi", None): (1920, 1280),
    ("drawable-port-mdpi", None): (320, 480),
    ("drawable-port-hdpi", None): (480, 800),
    ("drawable-port-xhdpi", None): (720, 1280),
    ("drawable-port-xxhdpi", None): (960, 1600),
    ("drawable-port-xxxhdpi", None): (1280, 1920),
}
for (folder_name, _), (w, h) in splash_sizes.items():
    folder = RES / folder_name
    folder.mkdir(parents=True, exist_ok=True)
    draw_splash(w, h).save(folder / "splash.png")

print("Android icons and splash screens generated.")
