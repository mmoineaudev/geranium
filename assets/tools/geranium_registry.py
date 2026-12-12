"""GERANIUM asset registry — single source of truth for MANIFEST.json rows.

Pure Python (no bpy): imported by build_b0.py (Blender) and validate_manifest.py
(standalone). Caps per SPEC §4.10 v1.0 (D21):
  towers   <= 2500 tris / <= 3.0 m   enemies <= 800 / <= 2.0 m
  bosses   <= 4000 / <= 8.0 m        cottage <= 8000 / <= 12.0 m
  viewmodels <= 1200 / <= 0.6 m      props   <= 600 / <= 6.0 m
  landmarks (gate arch) <= 4000 / <= 8.0 m
Pickups follow the props cap. dims cap = max(x, y, z) of the bounding box.
B3 (owner test remarks 2026-12-12): cottage interior kit + luminescent
props. The interior kit is room-scale (furnished one-room interior kept as
a SEPARATE asset so the owner-approved cottage shell stays untouched), so
it carries the cottage cap; glow flowers/campfires follow the props cap.
  interior <= 8000 tris / <= 12.0 m
"""

CAPS = {
    "tower":     {"tris": 2500, "dim_m": 3.0},
    "enemy":     {"tris": 800,  "dim_m": 2.0},
    "boss":      {"tris": 4000, "dim_m": 8.0},
    "cottage":   {"tris": 8000, "dim_m": 12.0},
    "interior":  {"tris": 8000, "dim_m": 12.0},
    "gate_arch": {"tris": 4000, "dim_m": 8.0},
    "viewmodel": {"tris": 1200, "dim_m": 0.6},
    "prop":      {"tris": 600,  "dim_m": 6.0},
    "pickup":    {"tris": 600,  "dim_m": 6.0},
}

PALETTES = {
    "tower":     "geranium-towers-v1",
    "enemy":     "geranium-enemies-v1",
    "boss":      "geranium-bosses-v1",
    "cottage":   "geranium-landmarks-v1",
    "interior":  "geranium-landmarks-v1",
    "gate_arch": "geranium-landmarks-v1",
    "viewmodel": "geranium-viewmodels-v1",
    "prop":      "geranium-props-v1",
    "pickup":    "geranium-props-v1",
}

# id, class, batch, needed_by — order = manifest order
# §4.3 tower families in play order; §4.5 enemies by unlock wave; §4.6 boss cycle.
_TOWERS = [
    ("frost", "Frost Spire"), ("bolt", "Bolt Turret"), ("mortar", "Mortar"),
    ("arc", "Arc Coil"), ("barricade", "Barricade"), ("beacon", "Amber Beacon"),
    ("ember", "Ember Vent"),
]
_ENTITIES = [
    ("creepling", 1), ("skitter", 3), ("boulder", 5), ("moth", 7), ("mole", 9),
    ("carapace", 11), ("spore", 13), ("blob", 15), ("sapper", 17), ("phantom", 19),
]
_BOSSES = ["warden", "broodmother", "tunnelking", "frostrevenant", "geranium"]
_VIEWMODELS = ["pip", "chatter", "thumper", "longlook", "geranium"]
_PROPS = ["tree_pine", "tree_round", "tree_palm", "rock", "flower", "grass_tuft"]
_PICKUPS = ["coin_stash", "buff_swift_roots", "buff_fast_hands",
            "buff_gold_tooth", "buff_extra_magazine", "buff_war_bloom"]
# B3 (owner test remarks 2026-12-12: "the inside of the house should be
# decorated" + "a few light sources (luminescent flowers, campfires)").
_GLOWFLOWERS = ["pink", "amber", "violet"]   # emissive variants of prop_flower
_CAMPFIRES = ["", "_pit"]                    # log pile / wide stone pit + tripod


def _row(eid, cls, batch, needed_by):
    return {
        "id": eid, "class": cls, "batch": batch, "needed_by": needed_by,
        "file": "assets/models/%s.glb" % eid, "palette": PALETTES[cls],
        "status": "pending", "tris": None, "dims_m": None, "sha256": None,
        "renders": [], "owner_review": False,
    }


def all_entities():
    rows = []
    # B0: landmarks first, then towers family-major L1..L3
    rows.append(_row("cottage", "cottage", "B0", "P6"))
    rows.append(_row("gate_arch", "gate_arch", "B0", "P6"))
    for fam, _label in _TOWERS:
        for lvl in (1, 2, 3):
            rows.append(_row("tower_%s_l%d" % (fam, lvl), "tower", "B0", "P6"))
    # B1: enemies + bosses
    for name, _unlock in _ENTITIES:
        rows.append(_row("enemy_%s" % name, "enemy", "B1", "P5"))
    for name in _BOSSES:
        rows.append(_row("boss_%s" % name, "boss", "B1", "P5"))
    # B2: viewmodels + prop kit + pickups
    for name in _VIEWMODELS:
        rows.append(_row("viewmodel_%s" % name, "viewmodel", "B2", "P7"))
    for name in _PROPS:
        rows.append(_row("prop_%s" % name, "prop", "B2", "P7"))
    for name in _PICKUPS:
        rows.append(_row("pickup_%s" % name, "pickup", "B2", "P7"))
    # B3: cottage interior kit + luminescent props (owner test remarks
    # 2026-12-12). Interior is room-scale -> cottage cap; glow props -> props cap.
    rows.append(_row("cottage_interior", "interior", "B3", "P6"))
    for name in _GLOWFLOWERS:
        rows.append(_row("prop_flower_glow_%s" % name, "prop", "B3", "P7"))
    for name in _CAMPFIRES:
        rows.append(_row("prop_campfire%s" % name, "prop", "B3", "P7"))
    return rows


def b0_ids():
    return [e["id"] for e in all_entities() if e["batch"] == "B0"]


if __name__ == "__main__":
    rows = all_entities()
    print("total rows:", len(rows))
    from collections import Counter
    print(Counter((r["batch"], r["class"]) for r in rows))