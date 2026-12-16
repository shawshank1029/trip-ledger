"""Draw the 旅帳 home-screen icon. Run from the repo root: python3 scripts/render-icon.py"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONT = "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"
RED = (184, 67, 47)
CREAM = (246, 240, 230)
RING = (243, 214, 206)


def render(size: int) -> Image.Image:
    image = Image.new("RGB", (size, size), RED)
    draw = ImageDraw.Draw(image)
    inset = max(2, round(size * 0.075))
    stroke = max(2, round(size * 0.02))
    draw.ellipse(
        (inset, inset, size - 1 - inset, size - 1 - inset),
        outline=CREAM,
        width=stroke,
    )
    if size >= 64:
        gap = max(2, round(size * 0.014))
        inner = inset + stroke + gap
        draw.ellipse(
            (inner, inner, size - 1 - inner, size - 1 - inner),
            outline=RING,
            width=max(1, round(size * 0.008)),
        )
    font = ImageFont.truetype(FONT, size=round(size * (0.5 if size < 64 else 0.46)))
    draw.text((size / 2, size / 2 - size * 0.02), "旅", font=font, fill=CREAM, anchor="mm")
    return image


def main() -> None:
    outputs = {
        512: ROOT / "icons" / "icon-512.png",
        192: ROOT / "icons" / "icon-192.png",
        180: ROOT / "apple-touch-icon.png",
        32: ROOT / "icons" / "favicon-32.png",
    }
    for size, path in outputs.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        render(size).save(path, "PNG")


if __name__ == "__main__":
    main()
