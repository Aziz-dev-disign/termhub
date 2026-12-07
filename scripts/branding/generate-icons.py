#!/usr/bin/env python3
"""Generate TermHub icons and logo from the branding source image.

Dev-only tool (needs Pillow; macOS `iconutil` for the .icns). Not part of the
build: its outputs are committed. Re-run after changing the source image:

    python3 scripts/branding/generate-icons.py
"""
import os
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SOURCE = os.path.join(ROOT, 'assets', 'branding', 'termhub-branding-source.png')

# Geometry measured on the 1536x1024 source (bright border of the app icon).
ICON_BOX = (119, 298, 486, 652)  # rounded square, left of the image
ICON_RADIUS = 88  # corner radius in source pixels
LOGO_BOX = (600, 390, 1500, 600)  # mark + "TermHub" wordmark, with margin

CANVAS = 1024  # macOS app icon canvas
BODY = 824  # Apple template: 824x824 body, 100 px transparent margin


def rounded_mask(size, radius):
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=radius * 4, fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def app_icon(src):
    body = src.crop(ICON_BOX).resize((BODY, BODY), Image.LANCZOS).convert('RGBA')
    scale = BODY / (ICON_BOX[2] - ICON_BOX[0])
    body.putalpha(rounded_mask(BODY, round(ICON_RADIUS * scale)))
    canvas = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
    offset = (CANVAS - BODY) // 2
    canvas.paste(body, (offset, offset), body)
    return canvas


def write_icns(icon, out_path):
    with tempfile.TemporaryDirectory() as tmp:
        iconset = os.path.join(tmp, 'icon.iconset')
        os.mkdir(iconset)
        for size in (16, 32, 128, 256, 512):
            icon.resize((size, size), Image.LANCZOS).save(os.path.join(iconset, f'icon_{size}x{size}.png'))
            icon.resize((size * 2, size * 2), Image.LANCZOS).save(os.path.join(iconset, f'icon_{size}x{size}@2x.png'))
        subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', out_path], check=True)


def main():
    src = Image.open(SOURCE).convert('RGB')
    icon = app_icon(src)

    build_dir = os.path.join(ROOT, 'apps', 'desktop', 'build')
    os.makedirs(build_dir, exist_ok=True)
    icon.save(os.path.join(build_dir, 'icon.png'))  # 1024x1024, dev dock icon + packaging source
    if shutil.which('iconutil'):
        write_icns(icon, os.path.join(build_dir, 'icon.icns'))

    renderer_assets = os.path.join(ROOT, 'apps', 'desktop', 'src', 'renderer', 'src', 'assets')
    os.makedirs(renderer_assets, exist_ok=True)
    # UI mark: cropped to the rounded body (no transparent margin), 128 px for retina at <= 64 px.
    body = icon.crop(((CANVAS - BODY) // 2,) * 2 + ((CANVAS + BODY) // 2,) * 2)
    body.resize((128, 128), Image.LANCZOS).save(os.path.join(renderer_assets, 'termhub-mark.png'), optimize=True)

    docs_assets = os.path.join(ROOT, 'docs', 'assets')
    os.makedirs(docs_assets, exist_ok=True)
    src.crop(LOGO_BOX).save(os.path.join(docs_assets, 'termhub-logo.png'), optimize=True)
    icon.resize((256, 256), Image.LANCZOS).save(os.path.join(docs_assets, 'termhub-icon.png'), optimize=True)


if __name__ == '__main__':
    main()
