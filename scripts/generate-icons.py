"""Regenerate checked-in extension icons from the supplied artwork. Requires Pillow."""
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
source = root / "assets" / "overlaY.png"
output = root / "static" / "icons"
output.mkdir(parents=True, exist_ok=True)

with Image.open(source) as image:
    # Center crop, not stretch. Preserve the supplied artwork and alpha transparency.
    side = min(image.size)
    left = (image.width - side) // 2
    top = (image.height - side) // 2
    square = image.crop((left, top, left + side, top + side)).convert("RGBA")
    for size in (16, 32, 48, 128):
        destination = output / f"icon-{size}.png"
        square.resize((size, size), Image.Resampling.LANCZOS).save(destination, optimize=True)
        print(f"{destination.relative_to(root)}: {size}×{size}")
