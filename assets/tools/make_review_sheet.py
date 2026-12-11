#!/usr/bin/env python3
"""make_review_sheet.py — assemble B0 render pairs into one owner review sheet.

Pure collection/presentation: reads assets/renders/<entity>_a.png (3/4 view)
and <entity>_b.png (front view) for every B0 entity in MANIFEST order and
montages them into a single labeled contact sheet. No re-rendering.

Run:  python3 assets/tools/make_review_sheet.py
Out:  assets/reviews/B0_review_sheet.png
"""
import json
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RENDERS = os.path.join(ROOT, "assets", "renders")
OUT_DIR = os.path.join(ROOT, "assets", "reviews")
OUT = os.path.join(OUT_DIR, "B0_review_sheet.png")

CELL_W, CELL_H = 640, 480          # 0.8x of the 800x600 renders
LABEL_W = 300
CAP_H = 40
ROW_H = CELL_H + CAP_H
HEADER_H = 124

BG = (24, 26, 30)
FG = (235, 235, 235)
DIM = (150, 155, 160)
ROW_ALT = (32, 34, 39)


def font(size, bold=False):
    paths = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf" % ("-Bold" if bold else ""),
    ]
    for p in paths:
        if os.path.isfile(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def main():
    manifest = json.load(open(os.path.join(ROOT, "assets", "MANIFEST.json")))
    b0 = [e["id"] for e in manifest["entities"] if e["batch"] == "B0"]

    missing = []
    rows = []  # (entity_id, path_a, path_b)
    for eid in b0:
        pa = os.path.join(RENDERS, eid + "_a.png")
        pb = os.path.join(RENDERS, eid + "_b.png")
        rows.append((eid, pa, pb))
        for p in (pa, pb):
            if not os.path.isfile(p):
                missing.append(p)

    n = len(rows)
    W = LABEL_W + 2 * CELL_W + 3 * 8
    H = HEADER_H + n * ROW_H + 8
    sheet = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(sheet)

    f_title = font(34, bold=True)
    f_ent = font(26, bold=True)
    f_sub = font(17)
    f_cap = font(20)

    d.text((LABEL_W + 8, 14),
           "GERANIUM B0 review sheet — %d entities, %d renders" % (n, 2 * n),
           font=f_title, fill=FG)
    d.text((LABEL_W + 8, 58),
           "cottage + gate arch + 7 tower types x L1-L3 · MANIFEST order",
           font=f_sub, fill=DIM)
    d.text((LABEL_W + 8, 82),
           "left = 3/4 view (_a), right = front view (_b) · source: assets/renders/ "
           "(800x600, Cycles CPU, 32 spp)",
           font=f_sub, fill=DIM)

    for i, (eid, pa, pb) in enumerate(rows):
        y = HEADER_H + i * ROW_H
        if i % 2:
            d.rectangle([0, y, W, y + ROW_H], fill=ROW_ALT)
        d.text((12, y + CELL_H // 2 - 30), eid, font=f_ent, fill=FG)
        d.text((12, y + CELL_H // 2 + 6),
               "batch B0 / row %d of %d" % (i + 1, n), font=f_sub, fill=DIM)

        for j, (p, view) in enumerate(((pa, "3/4"), (pb, "front"))):
            x = LABEL_W + 8 + j * (CELL_W + 8)
            if os.path.isfile(p):
                im = Image.open(p).convert("RGB").resize(
                    (CELL_W, CELL_H), Image.Resampling.LANCZOS)
                sheet.paste(im, (x, y))
                d.rectangle([x, y, x + CELL_W, y + CELL_H], outline=(70, 74, 80))
                d.text((x + 8, y + CELL_H + 8), "%s — %s" % (eid, view),
                       font=f_cap, fill=FG)
            else:
                d.rectangle([x, y, x + CELL_W, y + CELL_H], fill=(60, 30, 30),
                            outline=(140, 60, 60))
                d.text((x + 8, y + CELL_H // 2 - 12), "MISSING: %s" % os.path.basename(p),
                       font=f_cap, fill=(255, 160, 160))

    os.makedirs(OUT_DIR, exist_ok=True)
    sheet.save(OUT)
    print("wrote %s (%dx%d, %d entities, %d renders)" % (OUT, W, H, n, 2 * n))
    if missing:
        print("MISSING RENDERS:")
        for p in missing:
            print("  " + p)
    else:
        print("no missing renders")


if __name__ == "__main__":
    main()