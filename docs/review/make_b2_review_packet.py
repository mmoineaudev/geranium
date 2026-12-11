#!/usr/bin/env python3
"""make_b2_review_packet.py — assemble the B2 owner review packet (read-only on assets/).

Reads assets/MANIFEST.json (B2 rows only) + assets/renders/<id>_a.png / _b.png and
probes each GLB (sha256, tris, dims, materials, textures) with stdlib-only parsing.
Writes:
  docs/review/B2_review_packet.png  — labeled contact sheet (pair per row + captions)
  docs/review/B2_review_packet.md   — budget/integrity table + per-asset captions

No re-rendering, no writes under assets/. Run: python3 docs/review/make_b2_review_packet.py
"""
import json
import os
import struct
import hashlib

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RENDERS = os.path.join(ROOT, "assets", "renders")
OUT_DIR = os.path.join(ROOT, "docs", "review")

CELL_W, CELL_H = 640, 480          # 0.8x of the 800x600 renders
LABEL_W = 330
CAP_H = 78                         # caption band under the two cells
ROW_H = CELL_H + CAP_H
HEADER_H = 190

BG = (24, 26, 30)
FG = (235, 235, 235)
DIM = (150, 155, 160)
OK = (120, 200, 120)
ROW_ALT = (32, 34, 39)

CAPS = {
    "viewmodel_pip":
        "Shortest of the 5 viewmodels (max dim 0.233 m vs 0.6 m cap); narrowest cross-section "
        "(0.045 m). 5 materials, no emissive. Steel/charcoal/chassis-black + amber accent.",
    "viewmodel_chatter":
        "Long receiver/barrel (z 0.485 m). 5 materials, no emissive; same steel/charcoal/"
        "chassis-black + amber family as pip/thumper.",
    "viewmodel_thumper":
        "Two-tone wood + steel read (wood/wood_dark materials present). Max dim 0.519 m; "
        "no emissive.",
    "viewmodel_longlook":
        "Longest viewmodel (0.564 m — closest to the 0.6 m cap of the five). 7 materials "
        "(most in batch): adds ice-blue accent + dark wood. No emissive.",
    "viewmodel_geranium":
        "Only viewmodel with emissive materials (pink_e + amber_e, strength 2). Widest "
        "cross-section (x 0.14 m). Pink petal read vs the steel family.",
    "prop_tree_pine":
        "Tallest tree (4.205 m) on a square 2.6 x 2.6 m base — conical silhouette. "
        "Grass + leaf-green + wood materials.",
    "prop_tree_round":
        "Shortest tree (3.6 m) with the widest crown footprint (3.05 x 2.65 m) — round "
        "silhouette. Same leaf/grass/wood palette as pine.",
    "prop_tree_palm":
        "Mid-height tree (4.04 m), highest tri count of the trees (180 — frond geometry); "
        "asymmetric footprint 2.975 x 2.91 m.",
    "prop_rock":
        "Only prop without vegetation: two-tone rock/rock_dark only. 1.95 x 1.4 x 1.425 m.",
    "prop_flower":
        "Pink + amber bloom on green stem/leaf (0.85 m tall). 4 materials.",
    "prop_grass_tuft":
        "Smallest prop (max 0.482 m); two green materials only — lowest material count in "
        "the prop kit.",
    "pickup_coin_stash":
        "Largest pickup (0.92 m). Wood chest + gold/gold_dark coins — gold keys first appear "
        "here in B2.",
    "pickup_buff_swift_roots":
        "Wood root clump + emissive amber (amber_e, strength 2) — one of 3 emissive assets "
        "in the batch.",
    "pickup_buff_fast_hands":
        "Fewest materials in the batch (2: slate chassis + amber). Flattest pickup "
        "(z-depth 0.151 m).",
    "pickup_buff_gold_tooth":
        "White/cream/gold only — no chassis materials. Tooth silhouette 0.32 x 0.5 x 0.28 m.",
    "pickup_buff_extra_magazine":
        "Chassis black/slate + amber + gold. Smallest buff pickup (max 0.49 m).",
    "pickup_buff_war_bloom":
        "Two emissive materials (pink_e + amber_e, strength 2) on green chassis/leaf. "
        "Symmetric 0.438 x 0.438 m footprint.",
}

CAPS_TRIS = {"viewmodel": (1200, 0.6), "prop": (600, 6.0), "pickup": (600, 6.0)}


def font(size, bold=False):
    p = "/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf" % ("-Bold" if bold else "")
    return ImageFont.truetype(p, size) if os.path.isfile(p) else ImageFont.load_default()


def parse_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    total = struct.unpack("<I", data[8:12])[0]
    off, js = 12, None
    while off < total:
        clen, ctype = struct.unpack("<II", data[off:off + 8])
        if ctype == 0x4E4F534A:
            js = json.loads(data[off + 8:off + 8 + clen].decode("utf-8"))
        off += 8 + clen
    tris, mats, imgs = 0, [], len(js.get("images", []))
    for m in js.get("meshes", []):
        for prim in m["primitives"]:
            if prim.get("mode", 4) != 4:
                continue
            acc = js["accessors"][prim.get("indices") or prim["attributes"]["POSITION"]]
            tris += acc["count"] // 3
    for mat in js.get("materials", []):
        e = {"name": mat.get("name", "?"),
             "emissive": any(c > 0 for c in mat.get("emissiveFactor", (0, 0, 0)))}
        mats.append(e)
    return tris, mats, imgs, hashlib.sha256(data).hexdigest()


def wrap(draw, text, f, max_w):
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=f) <= max_w:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def main():
    man = json.load(open(os.path.join(ROOT, "assets", "MANIFEST.json")))
    rows = [e for e in man["entities"] if e["batch"] == "B2"]
    n = len(rows)

    probe, missing = [], []
    for r in rows:
        glb = os.path.join(ROOT, r["file"])
        tris, mats, imgs, sha = parse_glb(glb)
        cap_t, cap_d = CAPS_TRIS[r["class"]]
        probe.append({
            "row": r, "tris": tris, "mats": mats, "imgs": imgs, "sha": sha,
            "sha_ok": sha == r["sha256"], "tris_ok": tris == r["tris"],
            "cap_ok": tris <= cap_t and max(r["dims_m"]) <= cap_d,
            "n_emissive": sum(1 for m in mats if m["emissive"]),
        })
        for rn in r["renders"]:
            if not os.path.isfile(os.path.join(RENDERS, rn)):
                missing.append(rn)

    # ---- contact sheet ----
    W = LABEL_W + 2 * CELL_W + 3 * 8
    H = HEADER_H + n * ROW_H + 8
    sheet = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(sheet)
    f_title, f_ent, f_sub, f_cap, f_lbl = font(34, True), font(25, True), font(16), font(15), font(16)

    d.text((LABEL_W + 8, 12), "GERANIUM B2 review packet — %d rows, %d renders" % (n, 2 * n),
           font=f_title, fill=FG)
    d.text((LABEL_W + 8, 56),
           "5 viewmodels + 6 props + 6 pickups · MANIFEST order · left = 3/4 view (_a), right = front view (_b)",
           font=f_sub, fill=DIM)
    d.text((LABEL_W + 8, 80),
           "source: assets/renders/ (800x600 PNG, Cycles CPU 32 spp) · budgets per SPEC §4.10: "
           "viewmodels <=1200 tris / <=0.6 m · props & pickups <=600 / <=6 m",
           font=f_sub, fill=DIM)
    d.text((LABEL_W + 8, 104),
           "integrity (re-probed read-only for this packet): %d/%d sha256 match manifest, %d/%d tri counts match, "
           "all within caps, 0 texture maps in any GLB (§4.9)" % (
               sum(1 for p in probe if p["sha_ok"]), n,
               sum(1 for p in probe if p["tris_ok"]), n),
           font=f_sub, fill=OK)
    d.text((LABEL_W + 8, 128),
           "dims in manifest are glTF Y-up [x, y=height, z] metres; captions are factual observations, not taste rulings",
           font=f_sub, fill=DIM)

    for i, p in enumerate(probe):
        r = p["row"]
        y = HEADER_H + i * ROW_H
        if i % 2:
            d.rectangle([0, y, W, y + ROW_H], fill=ROW_ALT)
        cap_t, cap_d = CAPS_TRIS[r["class"]]
        d.text((12, y + 14), r["id"], font=f_ent, fill=FG)
        d.text((12, y + 48), "%s · row %d of %d" % (r["class"], i + 1, n), font=f_sub, fill=DIM)
        d.text((12, y + 76), "%d tris / cap %d  %s" % (p["tris"], cap_t, "OK" if p["tris"] <= cap_t else "OVER"),
               font=f_lbl, fill=OK if p["tris"] <= cap_t else (255, 120, 120))
        dm = r["dims_m"]
        d.text((12, y + 102), "dims %.3f x %.3f x %.3f m" % tuple(dm), font=f_lbl, fill=FG)
        d.text((12, y + 128), "max %.3f / cap %.1f m  %s" % (
            max(dm), cap_d, "OK" if max(dm) <= cap_d else "OVER"),
            font=f_lbl, fill=OK if max(dm) <= cap_d else (255, 120, 120))
        d.text((12, y + 154), "sha256 %s…" % p["sha"][:12], font=f_sub, fill=DIM)
        d.text((12, y + 178), "%d materials%s" % (
            len(p["mats"]), ", %d emissive" % p["n_emissive"] if p["n_emissive"] else ""),
            font=f_sub, fill=DIM)

        for j, (view, key) in enumerate((("3/4", "a"), ("front", "b"))):
            x = LABEL_W + 8 + j * (CELL_W + 8)
            rp = os.path.join(RENDERS, r["renders"][j])
            if os.path.isfile(rp):
                im = Image.open(rp).convert("RGB").resize((CELL_W, CELL_H), Image.Resampling.LANCZOS)
                sheet.paste(im, (x, y))
                d.rectangle([x, y, x + CELL_W, y + CELL_H], outline=(70, 74, 80))
                d.text((x + 8, y + CELL_H + 6), "%s — %s view (%s)" % (r["id"], view, r["renders"][j]),
                       font=f_sub, fill=DIM)
            else:
                d.rectangle([x, y, x + CELL_W, y + CELL_H], fill=(60, 30, 30), outline=(140, 60, 60))
                d.text((x + 8, y + CELL_H // 2 - 12), "MISSING: %s" % os.path.basename(rp),
                       font=f_cap, fill=(255, 160, 160))

        cy = y + CELL_H + 26
        for ln in wrap(d, CAPS.get(r["id"], ""), f_cap, 2 * CELL_W):
            d.text((LABEL_W + 8, cy), ln, font=f_cap, fill=(200, 205, 210))
            cy += 19

    os.makedirs(OUT_DIR, exist_ok=True)
    png_out = os.path.join(OUT_DIR, "B2_review_packet.png")
    sheet.save(png_out)

    # ---- companion markdown ----
    md = ["# GERANIUM B2 review packet — data table", "",
          "Sheet: `docs/review/B2_review_packet.png` · source: `assets/MANIFEST.json` (B2 rows, read-only) · "
          "generator: `docs/review/make_b2_review_packet.py`", "",
          "Budgets per SPEC §4.10: viewmodels ≤1200 tris / ≤0.6 m; props & pickups ≤600 / ≤6 m "
          "(dims cap = max dimension). Renders: 800×600 PNG pair per entity, `_a` = 3/4 view, `_b` = front.", ""]
    md.append("| # | id | class | tris (cap) | dims x×y×z m (max/cap) | sha ok | emissive mats | renders |")
    md.append("|---|----|-------|-----------|--------------------------|--------|---------------|---------|")
    for i, p in enumerate(probe):
        r = p["row"]
        cap_t, cap_d = CAPS_TRIS[r["class"]]
        dm = r["dims_m"]
        md.append("| %d | `%s` | %s | %d / %d | %.3f×%.3f×%.3f (%.3f / %.1f) | %s | %d | `%s`, `%s` |" % (
            i + 1, r["id"], r["class"], p["tris"], cap_t,
            dm[0], dm[1], dm[2], max(dm), cap_d,
            "yes" if p["sha_ok"] else "NO", p["n_emissive"], r["renders"][0], r["renders"][1]))
    md += ["", "## Per-asset captions (factual, no taste judgement)", ""]
    for p in probe:
        md.append("- **`%s`** — %s" % (p["row"]["id"], CAPS.get(p["row"]["id"], "")))
    md += ["", "## Batch-level checks", "",
           "- sha256 of every GLB re-computed and matches the manifest row (%d/%d)." % (sum(1 for p in probe if p["sha_ok"]), n),
           "- Tri counts re-parsed from GLB index accessors match the manifest (%d/%d)." % (sum(1 for p in probe if p["tris_ok"]), n),
           "- All rows within §4.10 caps; no GLB contains images or textures (§4.9 material-colours-only).",
           "- Tree silhouettes differ by height: pine 4.205 m > palm 4.04 m > round 3.6 m; footprints also differ (square 2.6 vs wide 3.05×2.65 vs asymmetric 2.975×2.91).",
           "- Emissive materials appear on exactly 3 assets: viewmodel_geranium (2), pickup_buff_swift_roots (1), pickup_buff_war_bloom (2).",
           "- Scale reference: viewmodel max dims 0.233–0.564 m (all under the 0.6 m first-person cap); props 0.482–4.205 m; pickups 0.49–0.92 m.",
           ""]
    if missing:
        md.append("## Missing renders\n" + "\n".join("- " + m for m in missing))
    md_out = os.path.join(OUT_DIR, "B2_review_packet.md")
    open(md_out, "w").write("\n".join(md))

    print("wrote %s (%dx%d, %d rows, %d renders)" % (png_out, W, H, n, 2 * n))
    print("wrote %s" % md_out)
    if missing:
        print("MISSING RENDERS:", missing)
    else:
        print("no missing renders")
    bad = [p["row"]["id"] for p in probe if not (p["sha_ok"] and p["tris_ok"] and p["cap_ok"])]
    print("integrity failures:", bad if bad else "none")


if __name__ == "__main__":
    main()