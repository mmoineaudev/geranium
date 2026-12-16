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
B4 (SPEC v2.0, D54, 2026-12-14): four new tower families (Rail Gun,
Fire Cannon, Doom Cannon, Dart Thrower) at the owner-approved §4.3
proposal numbers. Same tower cap as the B0 families (2500 tris / 3.0 m),
same per-level row convention tower_<family>_l<level> that the game code
resolves through src/constants.js TOWER_MODEL_FAMILY.
B5 (SPEC v2.0, D44/D46, 2026-12-15): the v2 scatter batch — new non-glow
flower types replacing the retired grass tufts (~1 per 80 dry non-path land
tiles) + lanterns replacing the retired campfires (corridor lines + cottage
yard). Emissive-only law stands; props cap.
B6 (SPEC v2.0, D69, 2026-12-15): evil monster factory dressing for the D45
spawn zone ("The spawn area should be more detailed, it should look like an
evil monster factory"). Two NEW size classes, PROPOSED here and flagged in
assets/reviews/B6_evidence.md for the owner taste gate (D69):
  factory      <= 4000 tris / <= 8.0 m — spawn-zone structures, mirroring
                the gate_arch landmark cap (the only other spawn-zone
                architecture, D45).
  factory_prop <= 2500 tris / <= 3.0 m — factory dressing props (the B6
                card's stated prop envelope).
Dark palette + lava-glow accents; emissive via material colour only
(zero Light objects — the G14 light census stays untouched).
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
    # B6 (D69) — PROPOSED size classes, owner-gated (B6_evidence.md).
    "factory":      {"tris": 4000, "dim_m": 8.0},   # gate_arch precedent
    "factory_prop": {"tris": 2500, "dim_m": 3.0},   # B6 card envelope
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
    "factory":      "geranium-factory-v1",
    "factory_prop": "geranium-factory-v1",
}

# id, class, batch, needed_by — order = manifest order
# §4.3 tower families in play order; §4.5 enemies by unlock wave; §4.6 boss cycle.
_TOWERS = [
    ("frost", "Frost Spire"), ("bolt", "Bolt Turret"), ("mortar", "Mortar"),
    ("arc", "Arc Coil"), ("barricade", "Barricade"), ("beacon", "Amber Beacon"),
    ("ember", "Ember Vent"),
]
# B4 (SPEC v2.0 D54, 2026-12-14): the four new tower families, §1.6 play
# order slots 7-10 (Ember Vent removed from the roster by D55; its B0 asset
# rows stay until a separate ruling retires them). Family keys are the
# manifest family segment: tower_<family>_l<level> — V2-H wires these into
# TOWER_MODEL_FAMILY (railgun/rail_gun, firecannon/fire_cannon,
# doomcannon/doom_cannon, dartthrower/dart_thrower).
_B4_TOWERS = [
    ("railgun", "Rail Gun"),         # slot 7  — charge-tell hitscan sniper
    ("firecannon", "Fire Cannon"),   # slot 8  — short-range persistent burn
    ("doomcannon", "Doom Cannon"),   # slot 9  — anti-boss slow cannon
    ("dartthrower", "Dart Thrower"),  # slot 10 — piercing mid-range darts
]
_ENTITIES = [
    ("creepling", 1), ("skitter", 3), ("boulder", 5), ("moth", 7), ("mole", 9),
    ("carapace", 11), ("spore", 13), ("blob", 15), ("sapper", 17), ("phantom", 19),
]
_BOSSES = ["warden", "broodmother", "tunnelking", "frostrevenant", "geranium"]
_VIEWMODELS = ["pip", "chatter", "thumper", "longlook", "geranium"]
# B7 (SPEC D64, V3-D): the pickaxe viewmodel — the six-weapon Q cycle's sixth
# slot. Same viewmodel class/cap as B2 (<= 1200 tris / <= 0.6 m); a TOOL, so
# the row is needed_by V3-D and lands after the guns in the Q order.
_TOOLS = ["pickaxe"]
_PROPS = ["tree_pine", "tree_round", "tree_palm", "rock", "flower", "grass_tuft"]
_PICKUPS = ["coin_stash", "buff_swift_roots", "buff_fast_hands",
            "buff_gold_tooth", "buff_extra_magazine", "buff_war_bloom"]
# B3 (owner test remarks 2026-12-12: "the inside of the house should be
# decorated" + "a few light sources (luminescent flowers, campfires)").
_GLOWFLOWERS = ["pink", "amber", "violet"]   # emissive variants of prop_flower
_CAMPFIRES = ["", "_pit"]                    # log pile / wide stone pit + tripod
# B5 (SPEC v2.0, D44/D46, 2026-12-15): the v2 scatter batch. D44 — new
# non-glow flower types replacing the retired grass tufts at the ~1-per-80
# dry-non-path land law; the 3 B3 glow flowers keep the 1/1 200 night-light
# role. D46 — lanterns replacing the retired campfires: corridor lines at
# regular intervals + the cottage yard; emissive-only law stands (emissive
# glass + halo geometry, zero Light objects). Props cap (600 tris / 6 m).
_V2FLOWERS = ["daisy", "tulip", "clover", "allium"]   # D44 scatter types
_LANTERNS = ["", "_yard"]                             # corridor std / yard short
# B6 (SPEC v2.0, D69, 2026-12-15): evil monster factory dressing for the D45
# spawn zone. Structures (factory class) + dressing (factory_prop class);
# needed_by V3-C = the gamedev integration card that places the set in the
# zone with every D45 law intact.
_FACTORY_STRUCTURES = ["forgegate", "chimney", "vat"]   # spawn-zone structures
_FACTORY_PROPS = ["pipes", "conveyor", "scaffold",       # dressing set
                  "vent", "slagpile", "tank"]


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
    # B4 (SPEC v2.0, D54): four new tower families, family-major L1..L3 —
    # same convention and cap as the B0 tower rows (needed_by V2-H: the
    # roster code consumes these through the manifest once owner-approved).
    for fam, _label in _B4_TOWERS:
        for lvl in (1, 2, 3):
            rows.append(_row("tower_%s_l%d" % (fam, lvl), "tower", "B4", "V2-H"))
    # B5 (SPEC v2.0, D44/D46): v2 flower scatter types (D44 — replace the
    # retired grass tufts) + lanterns (D46 — replace the retired campfires).
    # Props cap; needed_by P7 like the other scatter props.
    for name in _V2FLOWERS:
        rows.append(_row("prop_flower_%s" % name, "prop", "B5", "P7"))
    for name in _LANTERNS:
        rows.append(_row("prop_lantern%s" % name, "prop", "B5", "P7"))
    # B6 (SPEC v2.0, D69): evil monster factory dressing for the D45 spawn
    # zone. Structures first (factory class), then dressing (factory_prop).
    # PROPOSED caps — owner-gated (B6_evidence.md flags them for D19).
    for name in _FACTORY_STRUCTURES:
        rows.append(_row("factory_%s" % name, "factory", "B6", "V3-C"))
    for name in _FACTORY_PROPS:
        rows.append(_row("factory_%s" % name, "factory_prop", "B6", "V3-C"))
    # B7 (SPEC D64, V3-D): the pickaxe viewmodel — the sixth weapon slot.
    for name in _TOOLS:
        rows.append(_row("viewmodel_%s" % name, "viewmodel", "B7", "V3-D"))
    return rows


def b0_ids():
    return [e["id"] for e in all_entities() if e["batch"] == "B0"]


if __name__ == "__main__":
    rows = all_entities()
    print("total rows:", len(rows))
    from collections import Counter
    print(Counter((r["batch"], r["class"]) for r in rows))