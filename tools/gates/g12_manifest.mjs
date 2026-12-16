// GERANIUM gate G12 — manifest (§4.10, SPEC §3.1, lands with P6).
//
//   node tools/gates/g12_manifest.mjs
//
// "Gates read the manifest only — no hardcoded asset lists; every row checked
// for file existence, digest, caps, render pair, review flag; partial batches
// stay incrementally green." (§4.10)
//
//   [1] the committed manifest: every ready row validates through the game's
//       own loader (src/assets/loader.js — the same code the browser boot
//       layer runs): file exists, sha256 matches, tris/dims RECOUNTED from
//       the GLB equal the row and stay within the §4.10 class caps, render
//       pair exists at 800×600, review flag is boolean
//   [2] the caps table in the loader diffs against the §4.10 sentence
//       parsed live from SPEC.html (no hardcoded lists on either side)
//   [3] the D19 integration gate: the loader REFUSES rows with
//       owner_review=false (integrateRow throws; approvedAssets excludes)
//   [4] tamper proof: a flipped GLB byte, a stale tris field, a missing
//       render and an over-cap row each fail the loader — the checks are
//       not rubber stamps
//   [5] no hardcoded asset lists in the loader source (no .glb paths, no
//       entity ids — render names derive from the row id)
//
// Exit 0 = GREEN, 1 = RED.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  ASSET_CAPS,
  renderPairFor,
  validateManifest,
  integrateRow,
  approvedAssets,
  ManifestError,
} from '../../src/assets/loader.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);

/** Repo-root-relative byte read (null when missing) — the loader's IO seam. */
function readBytes(rel) {
  try {
    return new Uint8Array(readFileSync(join(ROOT, rel)));
  } catch {
    return null;
  }
}
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------------------
// [1] The committed manifest validates through the game's own loader.
// ---------------------------------------------------------------------------
let manifest = null;
{
  try {
    manifest = JSON.parse(readFileSync(join(ROOT, 'assets', 'MANIFEST.json'), 'utf8'));
  } catch (e) {
    fail(`MANIFEST.json unparseable: ${e.message}`);
  }
}
if (manifest) {
  if (manifest.schema !== 1) fail(`manifest schema ${manifest.schema} != 1`);
  const { errors, stats } = validateManifest(manifest, { readBytes, hash });
  if (errors.length > 0) {
    for (const e of errors.slice(0, 12)) fail(e);
    if (errors.length > 12) fail(`…and ${errors.length - 12} more`);
  }
  if (errors.length === 0) {
    ok(`manifest: ${stats.rows} rows, ${stats.ready} ready, ${stats.pending} pending — every ready row validates (file, digest, tris/dims recounted from the GLB, caps, render pair, boolean review flag)`);
  }
  if (stats && stats.rows !== stats.ready + stats.pending) fail('row accounting broken');
  // B0 landed at P6: every B0 row must be ready AND owner-approved (the
  // REVIEW B0 ruling — "all reviewed, ok for me, please go on", 2026-12-11).
  const b0 = manifest.entities.filter((r) => r.batch === 'B0');
  const b0Bad = b0.filter((r) => r.status !== 'ready' || r.owner_review !== true);
  if (b0Bad.length > 0) fail(`B0 rows not ready/approved: ${b0Bad.map((r) => r.id).join(', ')}`);
  else ok(`B0 batch: all ${b0.length} rows ready + owner-approved (loader may integrate them)`);
  // Partial batches stay incrementally green (§4.10): pending rows never
  // block the gate; approved coverage is reported, never assumed.
  ok(`review coverage: ${stats.reviewed}/${stats.rows} rows owner-approved (D19)`);
}

// ---------------------------------------------------------------------------
// [2] The caps table diffs against §4.10 parsed live from SPEC.html.
// ---------------------------------------------------------------------------
{
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  const at = spec.indexOf('Asset manifest contract (D16');
  if (at < 0) {
    fail('SPEC.html: §4.10 section not found');
  } else {
    const seg = spec.slice(at, at + 3200)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&le;/g, '≤')
      .replace(/&nbsp;/g, ' ');
    const capsLine = seg.match(/Caps:(.*?)Voxel style/s);
    if (!capsLine) {
      fail('§4.10: caps sentence not found');
    } else {
      // "towers ≤ 2 500 tris / ≤ 3 m · enemies ≤ 800 / ≤ 2 m · …"
      const NAME = {
        towers: 'tower', enemies: 'enemy', bosses: 'boss', cottage: 'cottage',
        interior: 'interior', // D35/§4.10: the enterable cottage kit (D41 class)
        viewmodels: 'viewmodel', props: 'prop', 'landmarks (gate arch)': 'gate_arch',
        // D69/B6: the spawn-zone factory batch (structures + props-law repeats)
        'factory buildings': 'factory', 'factory props': 'factory_prop',
      };
      const parsed = new Map();
      for (const chunk of capsLine[1].split('·')) {
        const m = chunk.match(/([a-z()_ ]+?)\s*≤\s*([\d ]+)\s*(?:tris)?\s*\/\s*≤\s*([\d.]+)\s*m/);
        if (!m) { fail(`§4.10 caps sentence: unparsed segment "${chunk.trim()}"`); continue; }
        const cls = NAME[m[1].trim()];
        if (!cls) { fail(`§4.10 caps sentence: unknown class name "${m[1].trim()}"`); continue; }
        parsed.set(cls, {
          tris: Number.parseInt(m[2].replace(/\s/g, ''), 10),
          dimM: Number.parseFloat(m[3]),
        });
      }
      let bad = 0;
      for (const [cls, cap] of parsed) {
        const have = ASSET_CAPS[cls];
        if (!have) { bad++; fail(`caps: loader ASSET_CAPS missing class "${cls}" (doc has ${cap.tris}/${cap.dimM})`); continue; }
        if (have.tris !== cap.tris) { bad++; fail(`caps: ${cls} tris ${have.tris} != doc ${cap.tris}`); }
        if (Math.abs(have.dimM - cap.dimM) > 1e-9) { bad++; fail(`caps: ${cls} dim ${have.dimM} != doc ${cap.dimM}`); }
      }
      for (const cls of Object.keys(ASSET_CAPS)) {
        if (!parsed.has(cls) && cls !== 'pickup') {
          bad++; fail(`caps: loader has class "${cls}" the doc caps sentence does not`);
        }
      }
      // §4.10 lists no pickup cap — the registry's published mapping is
      // "pickups follow the props cap" (geranium_registry.py).
      if (ASSET_CAPS.pickup.tris !== ASSET_CAPS.prop.tris || ASSET_CAPS.pickup.dimM !== ASSET_CAPS.prop.dimM) {
        bad++; fail('caps: pickups must follow the props cap (registry mapping)');
      }
      if (bad === 0) {
        ok(`caps table: all ${parsed.size} doc classes match ASSET_CAPS (parsed live from §4.10; pickup→prop mapping per the registry)`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// [3] D19: the loader REFUSES owner_review=false rows.
// ---------------------------------------------------------------------------
if (manifest) {
  const probeId = manifest.entities[0].id;
  // a) integrateRow on an approved row returns it
  try {
    const row = integrateRow(manifest, probeId);
    if (row.id !== probeId) fail(`D19: integrateRow returned the wrong row for ${probeId}`);
    else ok(`D19: integrateRow approves owner-reviewed rows (${probeId})`);
  } catch (e) {
    fail(`D19: integrateRow refused an approved row: ${e.message}`);
  }
  // b) the same row with owner_review=false → refusal (the committed manifest
  //    is cloned in memory; nothing on disk is touched)
  const tampered = JSON.parse(JSON.stringify(manifest));
  tampered.entities[0].owner_review = false;
  let refused = false;
  try {
    integrateRow(tampered, probeId);
    fail('D19: integrateRow ACCEPTED an owner_review=false row');
  } catch (e) {
    refused = e instanceof ManifestError && /not owner-approved/.test(e.message);
    if (!refused) fail(`D19: wrong refusal for owner_review=false: ${e.message}`);
  }
  if (refused) ok('D19: integrateRow REFUSES owner_review=false rows (ManifestError)');
  // c) approvedAssets never includes unapproved rows
  const approved = approvedAssets(tampered).map((r) => r.id);
  if (approved.includes(probeId)) fail(`D19: approvedAssets included the unapproved ${probeId}`);
  else ok(`D19: approvedAssets excludes unapproved rows (${approved.length}/${tampered.entities.length})`);
  // d) a non-boolean review flag is a violation, never a silent pass
  const weird = JSON.parse(JSON.stringify(manifest));
  weird.entities[0].owner_review = 'yes';
  const { errors } = validateManifest(weird, { readBytes, hash });
  if (!errors.some((e) => /owner_review must be a boolean/.test(e))) {
    fail('D19: non-boolean owner_review slipped through validation');
  } else ok('D19: non-boolean owner_review fails validation');
  // e) the committed manifest integrates every ready row (no silent skips)
  let integrateBad = 0;
  for (const row of manifest.entities) {
    if (row.status !== 'ready') continue;
    try {
      integrateRow(manifest, row.id);
    } catch {
      integrateBad++;
    }
  }
  if (integrateBad > 0) fail(`D19: ${integrateBad} ready rows refused by integrateRow on the committed manifest`);
  else ok(`D19: every ready row on the committed manifest integrates (loader refuses nothing that is blessed)`);
}

// ---------------------------------------------------------------------------
// [4] Tamper proof — flipped byte, stale tris, missing render, over-cap row.
// ---------------------------------------------------------------------------
if (manifest) {
  const readyRow = manifest.entities.find((r) => r.status === 'ready');
  // a) one flipped byte in the GLB → digest mismatch (and the recount fails)
  {
    const bytes = readBytes(readyRow.file);
    const flipped = new Uint8Array(bytes);
    flipped[flipped.length - 1] ^= 0xff; // last byte (BIN chunk payload)
    const { errors } = validateManifest(
      { schema: 1, entities: [{ ...readyRow, file: 'tampered.glb' }] },
      { readBytes: (rel) => (rel === 'tampered.glb' ? flipped : readBytes(rel)), hash },
    );
    if (!errors.some((e) => /sha256 mismatch/.test(e))) {
      fail(`tamper: flipped byte in ${readyRow.file} did not fail the digest check`);
    } else ok(`tamper: flipped byte in ${readyRow.id} → sha256 mismatch (loader fails on tampered files)`);
  }
  // b) stale tris field (row blesses a count the file does not have)
  {
    const { errors } = validateManifest(
      { schema: 1, entities: [{ ...readyRow, tris: readyRow.tris + 1 }] },
      { readBytes, hash },
    );
    if (!errors.some((e) => /tris in file .* != manifest/.test(e))) {
      fail('tamper: stale tris field did not fail the recount');
    } else ok('tamper: stale tris field → recount mismatch (row must match the artifact)');
  }
  // c) missing render pair member
  {
    const rn = renderPairFor(readyRow.id)[0];
    const { errors } = validateManifest(
      { schema: 1, entities: [readyRow] },
      { readBytes: (rel) => (rel === `assets/renders/${rn}` ? null : readBytes(rel)), hash },
    );
    if (!errors.some((e) => new RegExp(`missing render ${rn}`).test(e))) {
      fail(`tamper: missing ${rn} did not fail the render-pair check`);
    } else ok(`tamper: missing render ${rn} → violation (render pairs are structural)`);
  }
  // d) over-cap row: the cottage (840 tris) reclassified as an enemy (cap 800)
  {
    const cot = manifest.entities.find((r) => r.class === 'cottage');
    if (!cot) fail('tamper: no cottage row to test the cap with');
    else {
      const { errors } = validateManifest(
        { schema: 1, entities: [{ ...cot, class: 'enemy' }] },
        { readBytes, hash },
      );
      if (!errors.some((e) => /tris \d+ > cap \d+/.test(e))) {
        fail('tamper: over-cap row did not fail the triangle cap');
      } else ok(`tamper: ${cot.id} under the enemy cap (840 > 800) → cap violation`);
    }
  }
}

// ---------------------------------------------------------------------------
// [5] No hardcoded asset lists in the loader (§4.10: "gates read the manifest
//     only — no hardcoded asset lists").
// ---------------------------------------------------------------------------
{
  const src = readFileSync(join(ROOT, 'src', 'assets', 'loader.js'), 'utf8')
    + readFileSync(join(ROOT, 'src', 'assets', 'gltf.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1 ');
  let bad = 0;
  if (/\.glb/.test(code)) { bad++; fail('hardcoded list: loader/gltf source contains a .glb path'); }
  if (/assets\/models\//.test(code)) { bad++; fail('hardcoded list: loader/gltf source contains an assets/models/ path'); }
  if (/\b(tower|enemy|boss|prop|pickup|viewmodel)_[a-z0-9_]+\b/.test(code)) {
    bad++; fail('hardcoded list: loader/gltf source contains entity ids');
  }
  if (bad === 0) ok('no hardcoded asset lists: rows, paths and render names all derive from the manifest');
}

console.log('');
if (failures === 0) {
  console.log('G12: GREEN — manifest ↔ disk (digest, caps, recounts, render pairs), D19 refusal, tamper proof, no hardcoded lists');
  process.exit(0);
} else {
  console.log(`G12: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}