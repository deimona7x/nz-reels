from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)

# --- NZ Reels app icon -------------------------------------------------------
BASE = 1024
S = 2048
SCALE = S / BASE


def px(value):
    return int(round(value * SCALE))


def color(value):
    value = value.lstrip("#")
    return np.array([int(value[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


def gradient(top, bottom, horizontal_mix=0.3):
    top = color(top)
    bottom = color(bottom)
    y = np.linspace(0.0, 1.0, S, dtype=np.float32)[:, None]
    x = np.linspace(0.0, 1.0, S, dtype=np.float32)[None, :]
    t = np.clip(y + (x - 0.5) * horizontal_mix, 0.0, 1.0)
    return top[None, None, :] * (1.0 - t[..., None]) + bottom[None, None, :] * t[..., None]


def glow(cx, cy, radius, hex_color, strength):
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / radius
    falloff = np.clip(1.0 - dist, 0.0, 1.0) ** 2.1
    return falloff[..., None] * color(hex_color)[None, None, :] * strength


bg = gradient("#08130f", "#15342b", 0.35)
bg += glow(px(790), px(180), px(430), "#ff5c7a", 0.14)
bg += glow(px(230), px(760), px(400), "#3fb6ff", 0.11)
bg += glow(px(500), px(520), px(520), "#62edc0", 0.16)
bg_img = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8), "RGB").convert("RGBA")

mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle(
    [px(26), px(26), px(BASE - 26), px(BASE - 26)],
    radius=px(238),
    fill=255,
)
bg_img.putalpha(mask)

# Decorative rings.
rings = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(rings)
d.ellipse([px(110), px(110), px(914), px(914)], outline=(205, 255, 238, 26), width=px(2))
d.arc([px(150), px(150), px(874), px(874)], start=200, end=340, fill=(255, 160, 178, 45), width=px(3))
d.arc([px(56), px(56), px(968), px(968)], start=25, end=115, fill=(135, 220, 255, 38), width=px(3))
bg_img = Image.alpha_composite(bg_img, rings)

# Monogram NZ.
MONOGRAM = "NZ"
font_path = Path(r"C:\Windows\Fonts\seguibl.ttf")
font = ImageFont.truetype(str(font_path), px(420))
text = "NZ"
# Measure and fit the monogram inside the intended area.
probe = ImageDraw.Draw(Image.new("RGBA", (S, S)))
bbox = probe.textbbox((0, 0), text, font=font)
target_width = px(560)
current_width = bbox[2] - bbox[0]
if current_width > target_width:
    font = ImageFont.truetype(str(font_path), int(font.size * target_width / current_width))
bbox = probe.textbbox((0, 0), text, font=font)
w = bbox[2] - bbox[0]
h = bbox[3] - bbox[1]
x = int((S - w) / 2 - bbox[0])
y = int(px(356) - bbox[1])

shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow).text((x, y + px(18)), text, font=font, fill=(0, 0, 0, 180))
shadow = shadow.filter(ImageFilter.GaussianBlur(px(24)))
bg_img = Image.alpha_composite(bg_img, shadow)

mono = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(mono)
d.text((x, y), text, font=font, fill=(250, 247, 236, 255))
bg_img = Image.alpha_composite(bg_img, mono)

# Play badge.
cx, cy, radius = 762, 772, 140
shadow2 = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow2).ellipse(
    [px(cx - radius), px(cy - radius + 20), px(cx + radius), px(cy + radius + 20)],
    fill=(0, 0, 0, 160),
)
shadow2 = shadow2.filter(ImageFilter.GaussianBlur(px(24)))
bg_img = Image.alpha_composite(bg_img, shadow2)

badge_field = gradient("#ff9aab", "#ff4169", 0.12)
badge = Image.fromarray(np.clip(badge_field, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
badge_mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(badge_mask).ellipse(
    [px(cx - radius), px(cy - radius), px(cx + radius), px(cy + radius)],
    fill=255,
)
badge.putalpha(badge_mask)
bg_img = Image.alpha_composite(bg_img, badge)

rim = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(rim).ellipse(
    [px(cx - radius), px(cy - radius), px(cx + radius), px(cy + radius)],
    outline=(255, 247, 238, 200),
    width=px(5),
)
bg_img = Image.alpha_composite(bg_img, rim)

play = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(play).polygon(
    [(px(cx - 48), px(cy - 78)), (px(cx - 48), px(cy + 78)), (px(cx + 76), px(cy))],
    fill=(255, 250, 242, 255),
)
bg_img = Image.alpha_composite(bg_img, play)

# Small decorative dots.
dots = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(dots)
d.ellipse([px(174), px(218), px(190), px(234)], fill=(199, 255, 238, 125))
d.ellipse([px(860), px(314), px(874), px(328)], fill=(255, 240, 218, 120))
d.ellipse([px(198), px(806), px(212), px(820)], fill=(151, 220, 255, 110))
bg_img = Image.alpha_composite(bg_img, dots)

final = bg_img.resize((BASE, BASE), Image.LANCZOS)
final.save(ASSETS / "icon.png")
final.save(ASSETS / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icons saved", ASSETS)
