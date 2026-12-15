#!/usr/bin/env python3
"""label_b6_evidence.py — draw labels onto the B6 yard evidence renders.

Blender's bundled python has no PIL, so build_b6.py renders the raw frames
plus an anchor sidecar (world-space label points projected through the
render camera -> pixel coords); this system-python step draws the labels.

Inputs  (raw frames + anchor sidecar written by build_b6.py, in scratch):
  <scratch>/b6_yard_day_raw.png    + <scratch>/b6_yard_anchors.json
  <scratch>/b6_yard_night_raw.png  (same sidecar)
Outputs:
  assets/renders/b6_factory_yard.png        (day arrangement, D69)
  assets/renders/b6_factory_yard_night.png  (night, emissive proof)

Run: python3 assets/tools/label_b6_evidence.py
"""
import json
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.dirname(HERE)
SCRATCH = "/home/neo/.hermes/profiles/blender/cache/scratch"
REPO = os.path.dirname(ASSETS)

# id -> (short label, measured max dim from the manifest at run time)
MAN = json.load(open(os.path.join(ASSETS, "MANIFEST.json")))
ROWS = {r["id"]: r for r in MAN["entities"]}


def _font(size):
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
              "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if os.path.isfile(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def label(src, dst, night, font_size=19):
    with open(os.path.join(SCRATCH, "b6_yard_anchors.json")) as f:
        meta = json.load(f)
    img = Image.open(src).convert("RGB")
    assert img.size == tuple(meta["res"]), (src, img.size, meta["res"])
    draw = ImageDraw.Draw(img)
    font = _font(font_size)

    # header band (facts only)
    head = "B6 factory yard — 9-piece evil-monster-factory dressing set (D69) in the committed D45 spawn zone"
    sub = ("zone ring r=%.1f m (baseR 17 + blobAmp 2.6) · margin ring r=%.1f m (+20 %%) · largest asset 6.61 m"
           % (meta["zone_r"], meta["margin_r"]))
    d = "night — emissive lava/amber accents carry the frame (material colour only, zero lights)" if night \
        else "day 3/4 aerial — footprint-fit proof: whole set inside the zone ring, margin to spare"
    ty = 10
    for text, fill, fnt, fsize in ((head, (245, 246, 248), _font(21), 21),
                                   (sub, (200, 205, 212), font, font_size),
                                   (d, (255, 205, 130) if not night else (255, 170, 90), font, font_size)):
        tw = draw.textlength(text, font=fnt)
        x = (img.width - tw) / 2
        draw.rectangle([x - 8, ty - 4, x + tw + 8, ty + fsize + 6], fill=(12, 13, 16))
        draw.text((x, ty), text, fill=fill, font=fnt)
        ty += fsize + 10
    header_bottom = ty

    # labels: greedy collision-free placement. Anchors sorted by x; each
    # label tries increasing heights above its anchor until its box clears
    # every already-placed box (and the header band). Deterministic.
    anchors = sorted(meta["anchors"].items(), key=lambda kv: kv[1][0])
    placed = []
    for eid, (px, py) in anchors:
        r = ROWS[eid]
        text = "%s · %.2f m" % (eid, max(r["dims_m"]))
        tw = draw.textlength(text, font=font)
        th = font_size + 8
        bw = tw + 12
        chosen = None
        for off in (30, 62, 94, 126, 158, 190):
            y = py - off - th
            if y < header_bottom + 6:
                continue
            x = min(max(px - bw / 2, 6), img.width - bw - 6)
            box = (x, y, x + bw, y + th)
            hit = any(not (box[2] <= p[0] or box[0] >= p[2]
                           or box[3] <= p[1] or box[1] >= p[3]) for p in placed)
            if not hit:
                chosen = (box, x, y)
                break
        if chosen is None:  # fallback: highest free slot
            y = header_bottom + 6
            x = min(max(px - bw / 2, 6), img.width - bw - 6)
            chosen = ((x, y, x + bw, y + th), x, y)
        box, x, y = chosen
        placed.append(box)
        # stem + anchor dot
        draw.line([px, y + th, px, py - 4], fill=(150, 155, 165), width=2)
        draw.ellipse([px - 3, py - 3, px + 3, py + 3], fill=(255, 170, 80))
        # label box
        draw.rectangle([x, y, x + bw, y + th], fill=(12, 13, 16))
        draw.rectangle([x, y, x + bw, y + th], outline=(90, 96, 106))
        draw.text((x + 6, y + 4), text, fill=(235, 238, 242), font=font)

    img.save(dst)
    print("wrote %s (%dx%d, %.2f MB)" % (dst, img.width, img.height,
                                           os.path.getsize(dst) / 1e6))


if __name__ == "__main__":
    label(os.path.join(SCRATCH, "b6_yard_day_raw.png"),
          os.path.join(ASSETS, "renders", "b6_factory_yard.png"), night=False)
    label(os.path.join(SCRATCH, "b6_yard_night_raw.png"),
          os.path.join(ASSETS, "renders", "b6_factory_yard_night.png"), night=True)