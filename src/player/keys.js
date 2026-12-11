// GERANIUM — physical key bindings (SPEC §1.2, ruling D17).
//
// Three-free plain module: the browser controller and the G4 keybinding
// smoke drive the same map. Bindings are physical key codes (event.code)
// only — AZERTY-safe: the map never mentions layout-dependent key names,
// so the WASD cluster means the same physical keys on every layout (D17).
//
// P2 binds the FPS movement subset; P3 adds the §1.2 view bindings
// (Tab → toggleView, KeyP → toggleTimeStop).
// 1–7/H/R/Q/F land with P4+ phases — one physical-code map, never a second.

/** event.code → action, for every binding that exists so far (P3). */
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