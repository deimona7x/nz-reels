from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT_DIR = Path(__file__).resolve().parent.parent / "assets"
OUT_DIR.mkdir(parents=True, exist_ok=True)

BASE = 1024
S = 2048  # 2x supersampling
SCALE = S / BASE


def px(value):
    return int(round(value * SCALE))


def color(hex_value):
    hex_value = hex_value.lstrip("#")
    return np.array([int(hex_value[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


def linear_gradient(size, top, bottom, horizontal_mix=0.0):
    top = color(top)
    bottom = color(bottom)
    y = np.linspace(0.0, 1.0, size, dtype=np.float32)[:, None]
    x = np.linspace(0.0, 1.0, size, dtype=np.float32)[None, :]
    t = np.clip(y + (x - 0.5) * horizontal_mix, 0.0, 1.0)
    out = top[None, None, :] * (1.0 - t[..., None]) + bottom[None, None, :] * t[..., None]
    return out


def radial_glow(size, cx, cy, radius, color_rgb, strength):
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    distance = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / radius
    falloff = np.clip(1.0 - distance, 0.0, 1.0) ** 2.2
    return falloff[..., None] * color(color_rgb)[None, None, :] * strength


def shape_layer(draw_fn):
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(layer))
    return layer


def gradient_fill_mask(mask, top, bottom, horizontal_mix=0.0):
    field = linear_gradient(S, top, bottom, horizontal_mix)
    image = Image.fromarray(np.clip(field, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    image.putalpha(mask)
    return image


# --- Fundo arredondado -------------------------------------------------------
background = linear_gradient(S, "#061510", "#103a2f", 0.35)
background += radial_glow(S, px(515), px(590), px(440), "#3ce1b2", 0.20)
background += radial_glow(S, px(790), px(830), px(360), "#ff5377", 0.11)
background += radial_glow(S, px(220), px(180), px(300), "#6af0d0", 0.08)

bg_image = Image.fromarray(np.clip(background, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
alpha_mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(alpha_mask).rounded_rectangle(
    [px(26), px(26), px(BASE - 26), px(BASE - 26)],
    radius=px(235),
    fill=255,
)
bg_image.putalpha(alpha_mask)

# Anel decorativo discreto no fundo.
ring_mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(ring_mask).ellipse(
    [px(128), px(128), px(BASE - 128), px(BASE - 128)],
    outline=255,
    width=px(2.5),
)
ring_layer = Image.new("RGBA", (S, S), (255, 255, 255, 0))
ring_layer.putalpha(ring_mask.point(lambda v: int(v * 0.10)))
bg_image = Image.alpha_composite(bg_image, ring_layer)

# Brilho interno suave na parte superior.
inner_light_mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(inner_light_mask).ellipse(
    [px(-100), px(-260), px(1050), px(600)],
    fill=70,
)
inner_light = Image.new("RGBA", (S, S), (150, 255, 226, 0))
inner_light.putalpha(inner_light_mask)
bg_image = Image.alpha_composite(bg_image, inner_light.filter(ImageFilter.GaussianBlur(px(40))))

# --- Árvore de pinheiro ------------------------------------------------------
# Sombra suave atrás da árvore.
tree_shadow_mask = Image.new("L", (S, S), 0)
d = ImageDraw.Draw(tree_shadow_mask)
for points in [
    [(512, 135), (392, 430), (632, 430)],
    [(512, 298), (325, 660), (699, 660)],
    [(512, 505), (262, 892), (762, 892)],
]:
    d.polygon([(px(x), px(y)) for x, y in points], fill=170)
tree_shadow_mask = tree_shadow_mask.filter(ImageFilter.GaussianBlur(px(26)))
tree_shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
tree_shadow.putalpha(tree_shadow_mask)
tree_shadow = Image.alpha_composite(
    Image.new("RGBA", (S, S), (0, 0, 0, 0)),
    tree_shadow,
)
bg_image = Image.alpha_composite(bg_image, tree_shadow)

# Tronco.
trunk_mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(trunk_mask).rounded_rectangle(
    [px(476), px(842), px(548), px(952)],
    radius=px(18),
    fill=255,
)
bg_image = Image.alpha_composite(bg_image, gradient_fill_mask(trunk_mask, "#0d5945", "#083c2f"))

# Três camadas do pinheiro, com gradientes e contornos discretos.
tiers = [
    ([(512, 132), (388, 442), (636, 442)], "#d5fff1", "#83f1d0"),
    ([(512, 288), (318, 668), (706, 668)], "#82f0ce", "#38d6a8"),
    ([(512, 498), (252, 902), (772, 902)], "#3bd8aa", "#16a47a"),
]
for points, top, bottom in tiers:
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).polygon([(px(x), px(y)) for x, y in points], fill=255)
    layer = gradient_fill_mask(mask, top, bottom, 0.15)
    # Um contorno escuro bem fino separa visualmente as camadas sobrepostas.
    edge_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(edge_mask).line(
        [(px(x), px(y)) for x, y in [points[0], points[1]]],
        fill=255,
        width=px(3),
    )
    ImageDraw.Draw(edge_mask).line(
        [(px(x), px(y)) for x, y in [points[0], points[2]]],
        fill=255,
        width=px(3),
    )
    edge_mask = edge_mask.filter(ImageFilter.GaussianBlur(px(0.8)))
    edge_layer = Image.new("RGBA", (S, S), (5, 31, 25, 0))
    edge_layer.putalpha(edge_mask.point(lambda v: int(v * 0.34)))
    bg_image = Image.alpha_composite(bg_image, layer)
    bg_image = Image.alpha_composite(bg_image, edge_layer)

# --- Botão de play coral -----------------------------------------------------
PLAY_CX, PLAY_CY, PLAY_R = 512, 646, 158

shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow).ellipse(
    [px(PLAY_CX - PLAY_R), px(PLAY_CY - PLAY_R + 24), px(PLAY_CX + PLAY_R), px(PLAY_CY + PLAY_R + 24)],
    fill=(0, 0, 0, 150),
)
shadow = shadow.filter(ImageFilter.GaussianBlur(px(26)))
bg_image = Image.alpha_composite(bg_image, shadow)

circle_mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(circle_mask).ellipse(
    [px(PLAY_CX - PLAY_R), px(PLAY_CY - PLAY_R), px(PLAY_CX + PLAY_R), px(PLAY_CY + PLAY_R)],
    fill=255,
)
circle = gradient_fill_mask(circle_mask, "#ff8da1", "#ff3d66", 0.1)
bg_image = Image.alpha_composite(bg_image, circle)

# Brilho superior do botão.
highlight = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(highlight).ellipse(
    [px(PLAY_CX - 117), px(PLAY_CY - 136), px(PLAY_CX + 98), px(PLAY_CY - 6)],
    fill=(255, 255, 255, 42),
)
highlight = highlight.filter(ImageFilter.GaussianBlur(px(18)))
highlight.putalpha(Image.composite(highlight.getchannel("A"), Image.new("L", (S, S), 0), circle_mask))
bg_image = Image.alpha_composite(bg_image, highlight)

# Aro claro do botão.
rim = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(rim).ellipse(
    [px(PLAY_CX - PLAY_R), px(PLAY_CY - PLAY_R), px(PLAY_CX + PLAY_R), px(PLAY_CY + PLAY_R)],
    outline=(255, 246, 241, 210),
    width=px(5),
)
bg_image = Image.alpha_composite(bg_image, rim)

# Triângulo de play em creme, com uma sombra curta.
play_shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(play_shadow).polygon(
    [(px(474), px(558)), (px(474), px(734)), (px(635), px(646))],
    fill=(36, 9, 20, 80),
)
play_shadow = play_shadow.filter(ImageFilter.GaussianBlur(px(8)))
bg_image = Image.alpha_composite(bg_image, play_shadow)
play = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(play).polygon(
    [(px(463), px(548)), (px(463), px(744)), (px(640), px(646))],
    fill=(255, 249, 244, 255),
)
bg_image = Image.alpha_composite(bg_image, play)

# Pequenos pontos de brilho, bem discretos.
sparkles = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(sparkles)
d.ellipse([px(186), px(232), px(204), px(250)], fill=(190, 255, 234, 150))
d.ellipse([px(838), px(268), px(850), px(280)], fill=(255, 235, 210, 130))
d.ellipse([px(838), px(484), px(848), px(494)], fill=(170, 255, 231, 95))
d.ellipse([px(204), px(760), px(213), px(769)], fill=(255, 193, 209, 85))
bg_image = Image.alpha_composite(bg_image, sparkles)

# --- Exportação --------------------------------------------------------------
final = bg_image.resize((BASE, BASE), Image.LANCZOS)
final.save(OUT_DIR / "icon.png")
final.save(OUT_DIR / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icon salvo em", OUT_DIR)
