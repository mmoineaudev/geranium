// GERANIUM — GLB → THREE.Group converter (browser side, §4.10/D16).
//
// The vendored Three build ships no GLTFLoader, and the §4.10 voxel-style
// contract guarantees what the models can contain: flat-shaded geometry,
// material colours, NO texture maps, no skinning/animation/cameras. A
// minimal in-repo converter is therefore exact, deterministic and keeps the
// repo self-contained (§2.1: everything is generated at boot or shipped in
// the repo — nothing is fetched at runtime beyond the committed assets).
//
// The parse itself is the three-free core (assets/gltf.js) — the same code
// gate G12 validates every artifact with.

import * as THREE from 'three';
import { parseGLB, accessorView } from './gltf.js';

/** glTF pbrMetallicRoughness material → Lambert (the game's lit material). */
function materialFor(mat) {
  const pbr = mat?.pbrMetallicRoughness ?? {};
  const f = pbr.baseColorFactor ?? [1, 1, 1, 1];
  // baseColorFactor is LINEAR (glTF 2.0 §3.9); three's working space is
  // linear-sRGB, so setRGB in LinearSRGBColorSpace is the exact conversion.
  const color = new THREE.Color().setRGB(f[0], f[1], f[2], THREE.LinearSRGBColorSpace);
  const opts = {
    color,
    flatShading: true, // voxel style (§4.10): flat-shaded, material colours
    side: mat?.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  };
  const ef = mat?.emissiveFactor;
  if (ef) {
    const strength = mat?.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    opts.emissive = new THREE.Color().setRGB(ef[0], ef[1], ef[2], THREE.LinearSRGBColorSpace);
    opts.emissiveIntensity = strength;
  }
  return new THREE.MeshLambertMaterial(opts);
}

/**
 * Convert GLB bytes into a THREE.Group. Geometry + materials are shared per
 * primitive via the cache passed in (or fresh); callers clone the group for
 * multiple instances (THREE clones share geometry/material references).
 *
 * @param {Uint8Array} bytes the .glb
 * @param {{ cache?: Map }} opts optional material/geometry cache key space
 * @returns {THREE.Group}
 */
export function glbToGroup(bytes) {
  const { json, bin } = parseGLB(bytes);
  const group = new THREE.Group();
  const meshMatCache = new Map(); // material index → material (shared)
  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];

  for (const node of nodes) {
    if (node.mesh == null) continue;
    const mesh = meshes[node.mesh];
    if (!mesh) continue;
    for (const prim of mesh.primitives ?? []) {
      const posAcc = json.accessors[prim.attributes.POSITION];
      const positions = accessorView(json, bin, prim.attributes.POSITION);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      if (prim.attributes.NORMAL != null) {
        geo.setAttribute('normal', new THREE.BufferAttribute(accessorView(json, bin, prim.attributes.NORMAL), 3));
      }
      if (prim.indices != null) {
        const idx = accessorView(json, bin, prim.indices);
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
      }
      let mat = meshMatCache.get(prim.material);
      if (!mat) {
        mat = materialFor(json.materials?.[prim.material]);
        meshMatCache.set(prim.material, mat);
      }
      const meshObj = new THREE.Mesh(geo, mat);
      meshObj.userData.isAssetMesh = true;
      // Bake the node TRS (exports are flat single-node scenes; identity is
      // the common case — applyMatrix4 keeps normals correct either way).
      if (node.matrix || node.translation || node.rotation || node.scale) {
        const m = new THREE.Matrix4();
        if (node.matrix) m.fromArray(node.matrix); // column-major, glTF order
        else m.compose(
          new THREE.Vector3(...(node.translation ?? [0, 0, 0])),
          new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
          new THREE.Vector3(...(node.scale ?? [1, 1, 1])),
        );
        meshObj.applyMatrix4(m);
      }
      group.add(meshObj);
    }
  }
  if (group.children.length === 0) throw new Error('GLB produced no geometry');
  return group;
}

/**
 * Manifest-backed model loader for the browser boot layer.
 * `fetchBytes(relPath)` → Promise<Uint8Array> (throws when missing).
 * Models are parsed once and cached; `instantiate(id)` clones the template
 * (geometry + material references shared across every placed tower).
 */
export function createModelLoader({ fetchBytes, approve }) {
  const templates = new Map(); // modelId → THREE.Group
  const inflight = new Map();

  async function load(id) {
    if (templates.has(id)) return templates.get(id);
    if (inflight.has(id)) return inflight.get(id);
    const row = approve(id); // D19 gate — throws ManifestError on refusal
    const p = (async () => {
      const bytes = await fetchBytes(row.file);
      const group = glbToGroup(bytes);
      group.name = `model:${id}`;
      templates.set(id, group);
      return group;
    })();
    inflight.set(id, p);
    try {
      return await p;
    } finally {
      inflight.delete(id);
    }
  }

  return {
    load,
    /** Clone of a loaded template (shares geometry/material); null when absent. */
    template(id) {
      return templates.get(id) ?? null;
    },
    loadedIds() {
      return [...templates.keys()];
    },
  };
}