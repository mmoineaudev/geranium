// GERANIUM — physical key bindings (SPEC §1.2, ruling D17).
//
// Three-free plain module: the browser controller and the G4 keybinding
// smoke drive the same map. Bindings are physical key codes (event.code)
// only — AZERTY-safe: the map never mentions layout-dependent key names,
// so the WASD cluster means the same physical keys on every layout (D17).
//
// P2 binds the FPS movement subset; P3 adds the §1.2 view bindings
// (Tab → toggleView, KeyP → toggleTimeStop); P4 adds the §1.2 build
// bindings (Digit1–0 → arm1–arm10 palette slots — ten towers, D54/D55 —
// KeyH → hammer); P5 adds
// the §1.2 wave call (Enter → callWave, "ring the wave from anywhere");
// P7 adds the §1.2 weapon/interact bindings (KeyR → reload, KeyQ →
// cycleWeapon, KeyF → interact — cottage shop / mine rock); P8 adds the
// §1.2 pause menu (Escape → pause — resume, homestead, quit run). D38 adds
// the §1.2 sim-speed binding (KeyV → cycleSpeed — x1 → x2 → x3 → x4 → x5 →
// x1 since D52, fixed-tick substeps, §1.10). One physical-code map, never
// a second (D17). D51's wave buttons are DOM clicks, not keys — no binding.

/** event.code → action, for every binding that exists so far (D38). */
export const KEY_BINDINGS = Object.freeze({
  KeyW: 'forward',
  KeyA: 'left',
  KeyS: 'back',
  KeyD: 'right',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
  Space: 'jump',
  Tab: 'toggleView', // §1.2: switch FPS ↔ TD view (0.4 s flight, §1.10)
  KeyP: 'toggleTimeStop', // §1.2: time stop — sim frozen, camera/UI/build live (§1.10)
  KeyV: 'cycleSpeed', // §1.2 (D38/D52): sim speed — x1 → x2 → x3 → x4 → x5 → x1 (fixed-tick substeps, §1.10)
  Digit1: 'arm1', // §1.2: arm tower ghost for palette slots 1–0 (§1.5, D54/D55)
  Digit2: 'arm2',
  Digit3: 'arm3',
  Digit4: 'arm4',
  Digit5: 'arm5',
  Digit6: 'arm6',
  Digit7: 'arm7',
  Digit8: 'arm8', // D54/D55: the four v2 towers took slots 7–10
  Digit9: 'arm9',
  Digit0: 'arm10',
  KeyH: 'hammer', // §1.2: hammer mode — aim at a placed tower to upgrade (§1.5)
  Enter: 'callWave', // §1.2: ring the wave from anywhere (P5; dusk flow = P7, D12)
  KeyR: 'reload', // §1.2 (P7): reload (P7 — draws from the reserve, D15)
  KeyQ: 'cycleWeapon', // §1.2 (P7): Q / wheel cycle owned weapons (P7)
  KeyF: 'interact', // §1.2 (P7): F interact — cottage shop / mine rock (P7, §4.7)
  Escape: 'pause', // §1.2 (P8): pause menu — resume, homestead, quit run
  F1: 'toggleHelp', // §1.2 (D25): help overlay — toggle; sim frozen while open
});

/** Fresh input state; all actions false. */
export function createKeyState() {
  return {
    forward: false,
    back: false,
    left: false,
    right: false,
    sprint: false,
    jump: false,
    toggleView: false,
    toggleTimeStop: false,
    cycleSpeed: false, // D38: V held-state (the edge cycles the speed in main.js)
    arm1: false,
    arm2: false,
    arm3: false,
    arm4: false,
    arm5: false,
    arm6: false,
    arm7: false,
    arm8: false,
    arm9: false,
    arm10: false,
    hammer: false,
    callWave: false,
    reload: false,
    cycleWeapon: false,
    interact: false,
    pause: false,
    toggleHelp: false,
  };
}

/**
 * Apply one keydown (isDown=true) or keyup (isDown=false).
 * @returns {boolean} true when the code is a bound key (the caller may
 *   preventDefault); false for unbound codes, which never touch the state.
 */
export function applyKeyCode(state, code, isDown) {
  const action = KEY_BINDINGS[code];
  if (action === undefined) return false;
  state[action] = isDown;
  return true;
}