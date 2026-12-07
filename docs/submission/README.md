# Submission images

Logos, banners, a video cover and screenshots for the DoraHacks listing. Every file here is rendered from
[`src/brand.html`](src/brand.html): one `<section>` per image, shown by its `#id`.

| File | Size | Section |
| --- | --- | --- |
| `logo-tile.png` | 1024 × 1024, transparent corners | `#logo-tile` |
| `logo-ink.png`, `logo-paper.png` | 1024 × 1024 | `#logo-ink`, `#logo-paper` |
| `banner-ink-3x1.png`, `banner-paper-3x1.png` | 3000 × 1000 | `#banner-ink`, `#banner-paper` |
| `banner-ink-4x1.png`, `banner-paper-4x1.png` | 4000 × 1000 | `#banner-ink-wide`, `#banner-paper-wide` |
| `cover-ink-16x9.png` | 1920 × 1080 | `#cover-ink` |
| `screenshot-1-link.png` | 1600 × 1000 | `#shot-link`: welcome, open booking, a friend paying |
| `screenshot-2-outcomes.png` | 1600 × 1000 | `#shot-outcomes`: full house, hold ran out, refunded |
| `screenshot-3-venue.png` | 1600 × 1000 | `#shot-venue`: the demo cinema's site, the prefilled booking form, the venue page |
| `screenshot-4-desktop.png` | 1600 × 1000 | `#shot-desktop`: the desktop view of a full booking |

**Re-render:** `bash docs/submission/src/render.sh` (needs [agent-browser](https://www.npmjs.com/package/agent-browser)
and Python with Pillow).

**Captures.** The phones are cropped from desktop screenshots of the live site in
[`src/captures/`](src/captures/), taken at 1440 × 900 and 1.5x (2160 × 1350), as the demo people on Aevum testnet:
booking #5 (full house with a covered seat), #6 (refunded), #7 (hold ran out), the made-up demo cinema site
(`/demo/sixth-row-cinema`), and booking #16, opened from its button for the open and pay shots and then cancelled. The README images in `docs/assets` came from booking #5 and from #17, opened and cancelled the same way. To retake one, capture the same view at the same size and replace the file.
