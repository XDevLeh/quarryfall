/**
 * Quarryfall — chunk meshing.
 *
 * One quad per exposed block face, with baked directional light and
 * per-vertex ambient occlusion. The sky (and therefore the main light)
 * hangs below the island, so downward faces are the brightest.
 *
 * Vertex layout (7 floats):
 *   px, py, pz, u, v, shade, emissive
 */

import { ATLAS_GRID, BLOCKS, CHUNK_SIZE, FACE_LIGHT } from './config.js';

const CS = CHUNK_SIZE;
const STRIDE = 7;
const EPS = 0.0012;

// Face table. Corners are ordered bottom-left, bottom-right, top-right,
// top-left as seen from outside, which keeps the winding CCW.
const FACES = [
  { n: [1, 0, 0], light: FACE_LIGHT.px, corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], light: FACE_LIGHT.nx, corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], light: FACE_LIGHT.py, corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], light: FACE_LIGHT.ny, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], light: FACE_LIGHT.pz, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], light: FACE_LIGHT.nz, corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];

// Precompute which axes lie in the face plane (for AO samples).
for (const face of FACES) {
  const axis = face.n[0] !== 0 ? 0 : face.n[1] !== 0 ? 1 : 2;
  face.ta = (axis + 1) % 3;
  face.tb = (axis + 2) % 3;
}

const CORNER_UV = [
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
];

const AO_STRENGTH = 0.13;
const AO_CORNER = 0.56;

/** Build the interleaved mesh for one chunk. Returns null when it's empty. */
export function buildChunkMesh(world, cx, cy, cz) {
  const chunk = world.getChunk(cx, cy, cz);
  if (!chunk) return null;

  const baseX = cx * CS;
  const baseY = cy * CS;
  const baseZ = cz * CS;
  const verts = [];
  const data = chunk.data;
  let faces = 0;

  const solid = (x, y, z) => world.getBlock(x, y, z) !== 0;

  for (let ly = 0; ly < CS; ly++) {
    for (let lz = 0; lz < CS; lz++) {
      for (let lx = 0; lx < CS; lx++) {
        const id = data[lx + CS * (lz + CS * ly)];
        if (id === 0) continue;
        const def = BLOCKS[id];
        if (!def) continue;

        const x = baseX + lx;
        const y = baseY + ly;
        const z = baseZ + lz;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nx = x + face.n[0];
          const ny = y + face.n[1];
          const nz = z + face.n[2];
          if (solid(nx, ny, nz)) continue;

          // Tile selection: top / bottom / side.
          const tile =
            face.n[1] === 1 ? def.tiles.top : face.n[1] === -1 ? def.tiles.bottom : def.tiles.side;
          const col = tile % ATLAS_GRID;
          const row = Math.floor(tile / ATLAS_GRID);
          const u0 = (col + EPS) / ATLAS_GRID;
          const u1 = (col + 1 - EPS) / ATLAS_GRID;
          const v0 = (row + EPS) / ATLAS_GRID;
          const v1 = (row + 1 - EPS) / ATLAS_GRID;

          // Ambient occlusion per corner.
          const ao = [1, 1, 1, 1];
          for (let k = 0; k < 4; k++) {
            const c = face.corners[k];
            const sa = c[face.ta] === 1 ? 1 : -1;
            const sb = c[face.tb] === 1 ? 1 : -1;
            const offA = [0, 0, 0];
            const offB = [0, 0, 0];
            offA[face.ta] = sa;
            offB[face.tb] = sb;
            const s1 = solid(nx + offA[0], ny + offA[1], nz + offA[2]) ? 1 : 0;
            const s2 = solid(nx + offB[0], ny + offB[1], nz + offB[2]) ? 1 : 0;
            const sc = solid(
              nx + offA[0] + offB[0],
              ny + offA[1] + offB[1],
              nz + offA[2] + offB[2],
            )
              ? 1
              : 0;
            if (s1 && s2) ao[k] = AO_CORNER;
            else ao[k] = 1 - AO_STRENGTH * (s1 + s2 + sc);
          }

          const emis = def.glow || 0;
          const baseShade = face.light;
          const quad = new Array(4);

          for (let k = 0; k < 4; k++) {
            const c = face.corners[k];
            const shade = baseShade * ao[k];
            const uv = CORNER_UV[k];
            quad[k] = [
              x + c[0],
              y + c[1],
              z + c[2],
              uv[0] ? u1 : u0,
              uv[1] ? v1 : v0,
              shade,
              emis,
            ];
          }

          // Flip the split to avoid AO anisotropy.
          const flip = ao[0] + ao[2] > ao[1] + ao[3];
          const order = flip ? [1, 2, 3, 1, 3, 0] : [0, 1, 2, 0, 2, 3];
          for (let k = 0; k < 6; k++) {
            const v = quad[order[k]];
            verts.push(v[0], v[1], v[2], v[3], v[4], v[5], v[6]);
          }
          faces++;
        }
      }
    }
  }

  if (faces === 0) return null;

  return {
    data: new Float32Array(verts),
    vertexCount: verts.length / STRIDE,
    faceCount: faces,
    stride: STRIDE,
    center: { x: baseX + CS / 2, y: baseY + CS / 2, z: baseZ + CS / 2 },
    radius: Math.sqrt(3) * (CS / 2) + 0.75,
  };
}

export const MESH_STRIDE = STRIDE;
