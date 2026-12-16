// GERANIUM — manifest-driven asset loader (SPEC §4.10, §2.2 delegation
// contract, D16/D19/D21).
//
// gamedev consumes assets read-only THROUGH THE MANIFEST — never a hardcoded
// file list (§2.2). This module is the loader: it validates every row of
// assets/MANIFEST.json against the artifact on disk (existence, digest,
// triangle cap, dimension cap, render pair, review flag) and exposes the
// D19 integration gate — an entity is integrated only when its row is
// owner-approved.
//
// Three-free and IO-free: the pure checks run in Node (gate G12) with the
// caller injecting file reads + hashing; the browser boot layer injects its
// own fetch-backed reads. Semantics mirror the author-side validator
// (assets/tools/validate_manifest.py) — one contract, two runtimes.

import { parseGLB, meshStats, pngSize } from './gltf.js';

/**
 * §4.10 per-entity caps. Parsed live from SPEC.html by gate G12 (the gate
 * diffs this table against the document — no hardcoded lists anywhere).
 * "Pickups follow the props cap" is the registry's published mapping
 * (assets/tools/geranium_registry.py): §4.10 lists no pickup row.
 */
export const ASSET_CAPS = Object.freeze({
  tower: Object.freeze({ tris: 2500, dimM: 3.0 }),
  enemy: Object.freeze({ tris: 800, dimM: 2.0 }),
  boss: Object.freeze({ tris: 4000, dimM: 8.0 }),
  cottage: Object.freeze({ tris: 8000, dimM: 12.0 }),
  interior: Object.freeze({ tris: 8000, dimM: 12.0 }), // D35/§4.10: the enterable cottage kit (D41 class)
  gate_arch: Object.freeze({ tris: 4000, dimM: 8.0 }),
  viewmodel: Object.freeze({ tris: 1200, dimM: 0.6 }),
  prop: Object.freeze({ tris: 600, dimM: 6.0 }),
  pickup: Object.freeze({ tris: 600, dimM: 6.0 }),
  // D69 / B6 factory set (V3-H acceptance closure): the spawn-zone industrial
  // batch. Structures are landmark-scale, the six props follow the props cap.
  factory: Object.freeze({ tris: 2500, dimM: 8.0 }),
  factory_prop: Object.freeze({ tris: 600, dimM: 6.0 }),
});

/** The render pair every entity ships (§4.10), derived from the id. */
export function renderPairFor(id) {
  return [`${id}_a.png`, `${id}_b.png`];
}

/**
 * Validate one ready row against disk. Returns a list of violation strings
 * (empty = valid). `readBytes(relPath)` → Uint8Array | null; `hash(bytes)`
 * → hex digest; both injected so the module stays IO-free.
 */
export function validateRow(row, { readBytes, hash }) {
  const errs = [];
  const id = row.id ?? '(no id)';
  const cap = ASSET_CAPS[row.class];
  if (!cap) {
    errs.push(`${id}: unknown class "${row.class}" — no §4.10 cap defined`);
    return errs;
  }
  // The model file.
  if (!row.file) {
    errs.push(`${id}: ready row without a file`);
    return errs;
  }
  const bytes = readBytes(row.file);
  if (bytes == null) {
    errs.push(`${id}: missing file ${row.file}`);
    return errs;
  }
  // Digest: the file on disk must be the file the row blessed.
  const digest = hash(bytes);
  if (digest !== row.sha256) {
    errs.push(`${id}: sha256 mismatch (file ${String(digest).slice(0, 12)} != manifest ${String(row.sha256).slice(0, 12)})`);
  }
  // Structure: tris/dims recounted from the GLB must equal the row AND stay
  // within the class cap (max dim ≤ cap, §4.10).
  let stats;
  try {
    const { json } = parseGLB(bytes);
    stats = meshStats(json);
  } catch (e) {
    errs.push(`${id}: GLB parse failed: ${e.message}`);
    return errs;
  }
  if (stats.textures) {
    errs.push(`${id}: GLB contains images/textures (voxel style violation, §4.10)`);
    return errs;
  }
  if (stats.tris !== row.tris) {
    errs.push(`${id}: tris in file ${stats.tris} != manifest ${row.tris}`);
  }
  if (stats.tris > cap.tris) {
    errs.push(`${id}: tris ${stats.tris} > cap ${cap.tris}`);
  }
  const dims = row.dims_m ?? [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    if (Math.abs(stats.dims[k] - dims[k]) > 0.011) {
      errs.push(`${id}: dim[${k}] file ${stats.dims[k].toFixed(3)} != manifest ${JSON.stringify(dims)}`);
    }
  }
  const maxDim = Math.max(...stats.dims);
  if (maxDim > cap.dimM + 1e-6) {
    errs.push(`${id}: max dim ${maxDim.toFixed(3)} > cap ${cap.dimM} m`);
  }
  // Render pair: the field must name the derived pair, and both PNGs must
  // exist at 800×600 (§4.10 — structure, never aesthetics).
  const want = renderPairFor(id);
  if (JSON.stringify(row.renders) !== JSON.stringify(want)) {
    errs.push(`${id}: renders field ${JSON.stringify(row.renders)} != ${JSON.stringify(want)}`);
  }
  for (const rn of want) {
    const rb = readBytes(`assets/renders/${rn}`);
    if (rb == null) {
      errs.push(`${id}: missing render ${rn}`);
      continue;
    }
    const size = pngSize(rb);
    if (!size || size[0] !== 800 || size[1] !== 600) {
      errs.push(`${id}: render ${rn} is ${size ? `${size[0]}x${size[1]}` : 'not a PNG'}, not 800x600`);
    }
  }
  return errs;
}

/**
 * Validate a whole manifest. `readBytes` is repo-root-relative (the manifest's
 * `file` fields already carry the assets/ prefix). Batch-aware (§2.2):
 * pending rows carry no deliverable fields; B0 must be ready; landed batches
 * are fully validated. Returns { errors, stats }.
 */
export function validateManifest(manifest, { readBytes, hash }) {
  const errors = [];
  if (!manifest || manifest.schema !== 1) {
    return { errors: [`schema != 1 (got ${manifest && manifest.schema})`], stats: null };
  }
  const rows = manifest.entities ?? [];
  if (!Array.isArray(rows) || rows.length === 0) {
    return { errors: ['manifest has no entities'], stats: null };
  }
  const stats = { rows: rows.length, ready: 0, pending: 0, reviewed: 0, approved: 0 };
  const seen = new Set();
  for (const row of rows) {
    const id = row.id ?? '(no id)';
    if (seen.has(id)) errors.push(`${id}: duplicate row`);
    seen.add(id);
    if (typeof row.owner_review !== 'boolean') {
      errors.push(`${id}: owner_review must be a boolean (D19)`);
    } else if (row.owner_review) {
      stats.reviewed++;
    }
    if (row.status === 'pending') {
      stats.pending++;
      if (row.batch === 'B0') {
        errors.push(`${id}: B0 row must be ready, not pending (B0 landed at P6)`);
      }
      if (row.sha256 || row.tris || row.dims_m || (row.renders && row.renders.length)) {
        errors.push(`${id}: pending row carries deliverable fields`);
      }
      continue; // a planned "file" path is allowed on pending rows (§2.2)
    }
    stats.ready++;
    errors.push(...validateRow(row, { readBytes, hash }));
    if (row.status === 'ready' && row.owner_review === true) stats.approved++;
  }
  return { errors, stats };
}

/** Thrown by the D19 integration gate. */
export class ManifestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ManifestError';
  }
}

/**
 * The D19 integration gate (§4.10): an entity is integrated only when its
 * row is ready AND owner-approved. Returns the row; throws ManifestError
 * otherwise — the loader REFUSES unapproved rows, it never silently skips.
 */
export function integrateRow(manifest, id) {
  const row = (manifest.entities ?? []).find((r) => r.id === id);
  if (!row) throw new ManifestError(`asset "${id}" has no manifest row`);
  if (row.status !== 'ready') {
    throw new ManifestError(`asset "${id}" is not ready (status ${row.status})`);
  }
  if (row.owner_review !== true) {
    throw new ManifestError(`asset "${id}" is not owner-approved (D19) — refusing to integrate`);
  }
  return row;
}

/** Every row the loader is allowed to integrate (ready + owner-approved). */
export function approvedAssets(manifest) {
  return (manifest.entities ?? []).filter(
    (r) => r.status === 'ready' && r.owner_review === true,
  );
}