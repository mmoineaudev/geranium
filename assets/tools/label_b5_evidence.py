#!/usr/bin/env python3
"""label_b5_evidence.py — draw species labels onto the B5 evidence renders.

Blender's bundled python has no PIL, so build_b5.py renders the raw frames
plus anchor sidecars (world-space points projected through the render
camera -> pixel coords); this system-python step draws the labels.

Inputs  (raw frames + anchor sidecars written by build_b5.py, all in scratch):
  <scratch>/b5_field_raw.png        + <scratch>/b5_field_anchors.json
  <scratch>/b5_montage_raw.png      + <scratch>/b5_montage_anchors.json
Outputs:
  assets/renders/b5_flower_field.png          (D44 field arrangement)
  assets/reviews/B5_campfire_retirement.png   (D46 retirement montage)

Run: python3 assets/tools/label_b5_evidence.py
"""
import json
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.dirname(HERE)
SCRATCH = "/home/neo/.hermes/profiles/blender/cache/scratch"

FIELD_LABELS = {
    "prop_flower_daisy": "prop_flower_daisy (new, D44)",
    "prop_flower_tulip": "prop_flower_tulip (new, D44)",
    "prop_flower_clover": "prop_flower_clover (new, D44)",
    "prop_flower_allium": "prop_flower_allium (new, D44)",
    "prop_flower": "prop_flower (B2, kept)",
}
MONTAGE_LABELS = {
    "prop_campfire": "prop_campfire — B3, RETIRED by D46",
    "prop_lantern": "prop_lantern — NEW corridor lantern (D46)",
    "prop_lantern_yard": "prop_lantern_yard — NEW yard lantern (D46)",
}


def _font(size):
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
              "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if os.path.isfile(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def label(src, dst, anchor_json, labels, font_size=22, pad=8):
    with open(anchor_json) as f:
        meta = json.load(f)
    res = meta["res"]
    img = Image.open(src).convert("RGB")
    assert img.size == tuple(res), "raw render %s is %s, anchors expect %s" % (
        src, img.size, tuple(res))
    draw = ImageDraw.Draw(img)
    font = _font(font_size)
    for i, (eid, (px, py)) in enumerate(meta["anchors"].items()):
        text = labels[eid]
        tw = draw.textlength(text, font=font)
        x = min(max(px - tw / 2, pad), img.width - tw - pad)
        # 3-level stagger (below / above / below+30) so neighbouring
        # labels in adjacent species bands never collide.
        lev = i % 3
        y = py + 14 if lev == 0 else (py - font_size - 2 * pad if lev == 1
                                      else py + 44)
        y = min(max(y, pad), img.height - font_size - pad)
        draw.rounded_rectangle([x - pad, y - pad // 2, x + tw + pad,
                                y + font_size + pad // 2],
                               radius=6, fill=(12, 12, 16))
        draw.text((x, y), text, font=font, fill=(255, 255, 255))
    img.save(dst)
    print("wrote %s (%dx%d)" % (dst, img.width, img.height))


if __name__ == "__main__":
    label(os.path.join(SCRATCH, "b5_field_raw.png"),
          os.path.join(ASSETS, "renders", "b5_flower_field.png"),
          os.path.join(SCRATCH, "b5_field_anchors.json"), FIELD_LABELS)
    label(os.path.join(SCRATCH, "b5_montage_raw.png"),
          os.path.join(ASSETS, "reviews", "B5_campfire_retirement.png"),
          os.path.join(SCRATCH, "b5_montage_anchors.json"), MONTAGE_LABELS)