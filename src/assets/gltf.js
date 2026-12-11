// GERANIUM — glTF binary core (SPEC §4.10, D16/D19/D21).
//
// Three-free: runs in plain Node (gate G12 validates every committed artifact
// with this exact code) and in the browser (src/assets/glb-mesh.js turns the
// same parse into geometry). Mirrors the author-side validator
// (assets/tools/validate_manifest.py) so gamedev CI and the blender export
// step enforce one semantics, two runtimes.
//
// Voxel-style contract (§4.10): flat-shaded, material colours, NO texture
// maps — a GLB carrying images/textures is a violation, not a fallback.

/** componentType → typed array (glTF 2.0 §table 4.2–4.3). */
const COMPONENT_TYPES = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5124: Int32Array,
  5125: Uint32Array,
  5126: Float32Array,
};

/** type → component count. */
const TYPE_SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

const JSON_CHUNK = 0x4e4f534a; // 'JSON'
const BIN_CHUNK = 0x004e4942; // 'BIN\0'
const GLTF_MAGIC = 0x46546c67; // 'glTF'

/**
 * Parse a GLB container: magic, length, chunk walk.
 * @param {Uint8Array} bytes
 * @returns {{ json: object, bin: Uint8Array|null }}
 */
export function parseGLB(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12 || view.getUint32(0, true) !== GLTF_MAGIC) {
    throw new Error('not a GLB (bad magic)');
  }
  const length = view.getUint32(8, true);
  if (length !== bytes.byteLength) {
    throw new Error(`GLB length mismatch: header ${length} != file ${bytes.byteLength}`);
  }
  let json = null;
  let bin = null;
  let off = 12;
  while (off + 8 <= length) {
    const clen = view.getUint32(off, true);
    const ctype = view.getUint32(off + 4, true);
    const start = off + 8;
    if (start + clen > length) throw new Error('GLB chunk overruns file');
    if (ctype === JSON_CHUNK) {
      json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + clen)));
    } else if (ctype === BIN_CHUNK) {
      bin = bytes.subarray(start, start + clen);
    }
    off = start + clen;
  }
  if (json == null) throw new Error('GLB has no JSON chunk');
  return { json, bin };
}

/**
 * Raw typed-array view over an accessor's data (no copy when the bufferView
 * is tightly packed; deinterleaved copy when a byteStride is set).
 */
export function accessorView(json, bin, index) {
  const acc = json.accessors[index];
  if (!acc) throw new Error(`accessor ${index} missing`);
  const Ctor = COMPONENT_TYPES[acc.componentType];
  if (!Ctor) throw new Error(`unsupported componentType ${acc.componentType}`);
  const n = TYPE_SIZES[acc.type];
  if (!n) throw new Error(`unsupported accessor type ${acc.type}`);
  const bv = json.bufferViews[acc.bufferView];
  if (!bv) throw new Error(`bufferView ${acc.bufferView} missing`);
  if (!bin) throw new Error('accessor references the binary chunk but the GLB has none');
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const itemSize = Ctor.BYTES_PER_ELEMENT * n;
  const stride = bv.byteStride ?? 0;
  if (stride === 0 || stride === itemSize) {
    // Tight packing: zero-copy view when aligned, byte-exact copy otherwise.
    const len = acc.count * itemSize;
    const slice = bin.subarray(base, base + len);
    if (slice.byteOffset % Ctor.BYTES_PER_ELEMENT === 0) {
      return new Ctor(slice.buffer, slice.byteOffset, acc.count * n);
    }
    const out = new Ctor(acc.count * n);
    new Uint8Array(out.buffer).set(slice);
    return out;
  }
  // Interleaved: deinterleave into a tight copy.
  const out = new Ctor(acc.count * n);
  const row = new Ctor(n);
  for (let i = 0; i < acc.count; i++) {
    const src = new Ctor(bin.buffer, bin.byteOffset + base + i * stride, n);
    out.set(src, i * n);
  }
  return out;
}

/** glTF node TRS → column-major 4×4 (same layout as the Python validator). */
function nodeMatrix(n) {
  if (n.matrix) return n.matrix;
  const t = n.translation ?? [0, 0, 0];
  const r = n.rotation ?? [0, 0, 0, 1];
  const s = n.scale ?? [1, 1, 1];
  const [x, y, z, w] = r;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], (2 * (x * y + z * z)) * s[0],
    (2 * (x * z - y * w)) * s[0], 0,
    (2 * (x * y - z * w)) * s[1], (1 - 2 * (x * x + z * z)) * s[1],
    (2 * (y * z + x * w)) * s[1], 0,
    (2 * (x * z + y * w)) * s[2], (2 * (y * z - x * w)) * s[2],
    (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

function xformPoint(m, p) {
  const [x, y, z] = p;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/**
 * Structural stats of a parsed GLB: triangle count, bounding dimensions
 * (metres, glTF Y-up [x, y, z]) and the voxel-style texture flag.
 * @param {object} json the JSON chunk
 * @returns {{ tris: number, dims: number[], textures: boolean }}
 */
export function meshStats(json) {
  if (json.images?.length || json.textures?.length) {
    return { tris: 0, dims: [0, 0, 0], textures: true };
  }
  const acc = json.accessors ?? [];
  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];
  let tris = 0;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let mi = 0; mi < meshes.length; mi++) {
    const mats = nodes.filter((n) => n.mesh === mi).map(nodeMatrix);
    const use = mats.length ? mats : [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]];
    for (const prim of meshes[mi].primitives ?? []) {
      const ia = prim.indices;
      if (ia != null) tris += acc[ia].count / 3;
      else tris += acc[prim.attributes.POSITION].count / 3;
      const pa = acc[prim.attributes.POSITION];
      if (!pa.min || !pa.max) throw new Error('POSITION accessor lacks min/max');
      for (const m of use) {
        for (const cx of [pa.min[0], pa.max[0]]) {
          for (const cy of [pa.min[1], pa.max[1]]) {
            for (const cz of [pa.min[2], pa.max[2]]) {
              const p = xformPoint(m, [cx, cy, cz]);
              for (let k = 0; k < 3; k++) {
                if (p[k] < lo[k]) lo[k] = p[k];
                if (p[k] > hi[k]) hi[k] = p[k];
              }
            }
          }
        }
      }
    }
  }
  if (lo[0] === Infinity) throw new Error('no mesh geometry found');
  return { tris, dims: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], textures: false };
}

/** PNG IHDR dimensions (bytes 16..24, big-endian) or null when not a PNG. */
export function pngSize(bytes) {
  if (bytes.byteLength < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16, false), view.getUint32(20, false)];
}