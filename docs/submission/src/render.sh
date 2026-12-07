#!/usr/bin/env bash
# Renders every image in docs/submission from brand.html with agent-browser (headless Chrome).
# Usage: bash docs/submission/src/render.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$(dirname "$here")"
s=fh-brand
# id  width height scale  output
while read -r id w h scale file; do
  agent-browser --session "$s" set viewport "$w" "$h" "$scale" >/dev/null
  agent-browser --session "$s" open "file://$here/brand.html#$id" >/dev/null
  agent-browser --session "$s" wait 1500 >/dev/null
  agent-browser --session "$s" screenshot "#$id" "$out/$file" >/dev/null
  echo "$file"
done <<'LIST'
logo-tile         512  512  2 logo-tile.png
logo-ink          512  512  2 logo-ink.png
logo-paper        512  512  2 logo-paper.png
banner-ink        1500 500  2 banner-ink-3x1.png
banner-ink-wide   2000 500  2 banner-ink-4x1.png
banner-paper      1500 500  2 banner-paper-3x1.png
banner-paper-wide 2000 500  2 banner-paper-4x1.png
shot-link         1600 1000 1 screenshot-1-link.png
shot-outcomes     1600 1000 1 screenshot-2-outcomes.png
shot-venue        1600 1000 1 screenshot-3-venue.png
shot-desktop      1600 1000 1 screenshot-4-desktop.png
cover-ink         1920 1080 1 cover-ink-16x9.png
LIST
agent-browser --session "$s" close >/dev/null

# Chrome screenshots are opaque, so cut the tile's rounded corners out here (radius 112px at 2x).
python3 - "$out/logo-tile.png" <<'PY'
import sys
from PIL import Image, ImageDraw
path = sys.argv[1]
im = Image.open(path).convert("RGBA")
mask = Image.new("L", im.size, 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, im.width - 1, im.height - 1), radius=224, fill=255)
im.putalpha(mask)
im.save(path)
PY
