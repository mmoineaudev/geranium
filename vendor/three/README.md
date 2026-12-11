# vendor/three — vendored Three.js

- Version: **0.186.1** (r186), MIT (see LICENSE)
- Source: the `three` npm package, `build/three.module.js` + `build/three.core.js`
  (three.module.js re-exports the core split — both files must ship together).
- Vendored so the game runs fully offline (§2.1); nothing is fetched at runtime.
- Loaded via the importmap in `index.html` (`"three": "./vendor/three/three.module.js"`).
- Upgrade = replace both build files + this note, in one commit, with G1/G2 re-run.
