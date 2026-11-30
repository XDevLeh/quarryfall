/**
 * Quarryfall — deterministic value noise.
 *
 * Integer-hash based value noise (2D + 3D) with smooth interpolation and
 * fBm helpers. No tables, no allocations, stable across machines: the same
 * seed always rebuilds the same island.
 */

const HASH_X = 374761393;
const HASH_Y = 668265263;
const HASH_Z = 1274126177;
const HASH_S = 2654435761;

function hash2i(x, y, seed) {
  let h = Math.imul(x | 0, HASH_X) ^ Math.imul(y | 0, HASH_Y) ^ Math.imul(seed | 0, HASH_S);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function hash3i(x, y, z, seed) {
  let h =
    Math.imul(x | 0, HASH_X) ^
    Math.imul(y | 0, HASH_Y) ^
    Math.imul(z | 0, HASH_Z) ^
    Math.imul(seed | 0, HASH_S);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

export function makeNoise(seed = 1) {
  const s = seed | 0;

  function noise2(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = fade(xf);
    const v = fade(yf);
    const a = hash2i(xi, yi, s);
    const b = hash2i(xi + 1, yi, s);
    const c = hash2i(xi, yi + 1, s);
    const d = hash2i(xi + 1, yi + 1, s);
    const top = a + (b - a) * u;
    const bottom = c + (d - c) * u;
    return top + (bottom - top) * v;
  }

  function noise3(x, y, z) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const xf = x - xi;
    const yf = y - yi;
    const zf = z - zi;
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);

    const x00 = hash3i(xi, yi, zi, s);
    const x10 = hash3i(xi + 1, yi, zi, s);
    const x01 = hash3i(xi, yi + 1, zi, s);
    const x11 = hash3i(xi + 1, yi + 1, zi, s);
    const y00 = hash3i(xi, yi, zi + 1, s);
    const y10 = hash3i(xi + 1, yi, zi + 1, s);
    const y01 = hash3i(xi, yi + 1, zi + 1, s);
    const y11 = hash3i(xi + 1, yi + 1, zi + 1, s);

    const a = x00 + (x10 - x00) * u;
    const b = x01 + (x11 - x01) * u;
    const c = y00 + (y10 - y00) * u;
    const d = y01 + (y11 - y01) * u;
    const e = a + (b - a) * v;
    const f = c + (d - c) * v;
    return e + (f - e) * w;
  }

  function fbm2(x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let fx = x;
    let fy = y;
    for (let i = 0; i < octaves; i++) {
      sum += noise2(fx, fy) * amp;
      norm += amp;
      amp *= gain;
      fx = fx * lacunarity + 17.31;
      fy = fy * lacunarity - 9.17;
    }
    return sum / norm;
  }

  function fbm3(x, y, z, octaves = 3, lacunarity = 2, gain = 0.5) {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let fx = x;
    let fy = y;
    let fz = z;
    for (let i = 0; i < octaves; i++) {
      sum += noise3(fx, fy, fz) * amp;
      norm += amp;
      amp *= gain;
      fx = fx * lacunarity + 11.7;
      fy = fy * lacunarity - 5.3;
      fz = fz * lacunarity + 23.1;
    }
    return sum / norm;
  }

  /** Stable 0..1 random from up to three integer-ish inputs. */
  function rand(a, b = 0, c = 0) {
    return hash3i(Math.floor(a), Math.floor(b), Math.floor(c), s ^ 0x9e3779b9);
  }

  return { seed: s, noise2, noise3, fbm2, fbm3, rand };
}

export { hash2i, hash3i };
