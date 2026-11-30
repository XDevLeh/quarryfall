/**
 * Quarryfall — procedural texture atlas.
 *
 * Every block texture is painted at runtime into a single 256x256 canvas
 * (8x8 tiles of 32x32). No image files, no network requests.
 */

import { ATLAS_GRID, ATLAS_PIXELS, TILE, TILE_PIXELS } from './config.js';

const CELLS = 16; // logical pixels per tile side (drawn 2px each)
const UNIT = TILE_PIXELS / CELLS;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToCss(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

function shade(hex, amount) {
  const [r, g, b] = hexToRgb(hex);
  return rgbToCss(r + amount, g + amount, b + amount);
}

function mix(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToCss(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

/** Paint a single logical pixel (2x2 device pixels). */
function px(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x * UNIT, y * UNIT, UNIT, UNIT);
}

/** Fill the whole tile with jittered color variants. */
function field(ctx, rand, base, variance, extras = []) {
  for (let y = 0; y < CELLS; y++) {
    for (let x = 0; x < CELLS; x++) {
      let color = shade(base, (rand() - 0.5) * variance);
      for (const extra of extras) {
        if (rand() < extra.chance) color = shade(extra.color, (rand() - 0.5) * extra.variance);
      }
      px(ctx, x, y, color);
    }
  }
}

function speckle(ctx, rand, color, count, variance = 14) {
  for (let i = 0; i < count; i++) {
    px(ctx, (rand() * CELLS) | 0, (rand() * CELLS) | 0, shade(color, (rand() - 0.5) * variance));
  }
}

function paintDuskTop(ctx, rand) {
  field(ctx, rand, '#6b4b32', 30, [{ chance: 0.06, color: '#4a3220', variance: 12 }]);
  speckle(ctx, rand, '#7d5a3b', 26, 18);
  speckle(ctx, rand, '#4f6b3c', 16, 20); // mossy flecks
  speckle(ctx, rand, '#3a2718', 12, 8);
  // A couple of small stones.
  for (let i = 0; i < 4; i++) {
    const x = 1 + ((rand() * 13) | 0);
    const y = 1 + ((rand() * 13) | 0);
    px(ctx, x, y, '#8c8779');
    px(ctx, x + 1, y, '#77746a');
    px(ctx, x, y + 1, '#6c6a61');
  }
}

function paintDuskSide(ctx, rand) {
  field(ctx, rand, '#5a3f2a', 26);
  for (let y = 0; y < CELLS; y++) {
    if (y % 5 === 0) for (let x = 0; x < CELLS; x++) px(ctx, x, y, '#47301f');
    if (y % 5 === 2) for (let x = 0; x < CELLS; x++) if (rand() < 0.5) px(ctx, x, y, '#65482f');
  }
  // Wandering roots.
  for (let r = 0; r < 4; r++) {
    let x = (rand() * CELLS) | 0;
    for (let y = 0; y < CELLS; y++) {
      px(ctx, x, y, '#3b2a1b');
      if (rand() < 0.35) x = Math.max(0, Math.min(CELLS - 1, x + (rand() < 0.5 ? -1 : 1)));
    }
  }
  speckle(ctx, rand, '#6f5233', 22, 16);
}

function paintDuskRoot(ctx, rand) {
  field(ctx, rand, '#4b3523', 24);
  for (let r = 0; r < 5; r++) {
    let x = (rand() * CELLS) | 0;
    for (let y = 0; y < CELLS; y++) {
      px(ctx, x, y, '#33241a');
      if (rand() < 0.4) x = Math.max(0, Math.min(CELLS - 1, x + (rand() < 0.5 ? -1 : 1)));
    }
  }
  speckle(ctx, rand, '#6d5136', 18, 12);
}

function paintSlate(ctx, rand) {
  field(ctx, rand, '#8b8d84', 22, [{ chance: 0.08, color: '#777970', variance: 10 }]);
  // Bone-white mineral streaks.
  for (let i = 0; i < 5; i++) {
    let x = (rand() * CELLS) | 0;
    let y = (rand() * CELLS) | 0;
    const len = 3 + ((rand() * 5) | 0);
    for (let j = 0; j < len; j++) {
      if (x >= 0 && x < CELLS && y >= 0 && y < CELLS) px(ctx, x, y, '#c3c4b6');
      x += rand() < 0.6 ? 1 : 0;
      y += rand() < 0.5 ? 1 : rand() < 0.5 ? -1 : 0;
    }
  }
  // Hairline cracks.
  for (let i = 0; i < 4; i++) {
    let x = (rand() * CELLS) | 0;
    let y = (rand() * CELLS) | 0;
    for (let j = 0; j < 6; j++) {
      if (x >= 0 && x < CELLS && y >= 0 && y < CELLS) px(ctx, x, y, '#63655d');
      x += rand() < 0.5 ? 1 : 0;
      y += 1;
    }
  }
  speckle(ctx, rand, '#a2a49a', 20, 10);
}

function paintSlateVein(ctx, rand) {
  paintSlate(ctx, rand);
  let x = 3;
  for (let y = 0; y < CELLS; y++) {
    px(ctx, x, y, '#d7d8c9');
    if (rand() < 0.5) x = Math.max(0, Math.min(CELLS - 1, x + (rand() < 0.5 ? -1 : 1)));
  }
}

function paintLumenmoss(ctx, rand) {
  field(ctx, rand, '#24331e', 18);
  for (let i = 0; i < 26; i++) {
    const x = (rand() * CELLS) | 0;
    const y = (rand() * CELLS) | 0;
    const r = rand();
    px(ctx, x, y, r < 0.25 ? '#a6ff8a' : r < 0.55 ? '#6fdc5e' : '#41763c');
    if (rand() < 0.4) px(ctx, Math.min(CELLS - 1, x + 1), y, '#3d6b38');
  }
  for (let i = 0; i < 6; i++) {
    const x = 2 + ((rand() * 12) | 0);
    const y = 2 + ((rand() * 12) | 0);
    px(ctx, x, y, '#d8ffc4');
    px(ctx, x, y + 1, '#8dff76');
  }
}

function paintRootSide(ctx, rand) {
  field(ctx, rand, '#46301f', 22);
  // Long pale wood veins running vertically.
  for (const vx of [2, 3, 8, 12, 13]) {
    for (let y = 0; y < CELLS; y++) {
      const c = rand() < 0.75 ? '#8a6d4d' : '#a58a67';
      px(ctx, vx, y, c);
      if (rand() < 0.25) px(ctx, Math.min(CELLS - 1, vx + 1), y, '#5d442d');
    }
  }
  for (let y = 2; y < CELLS; y += 6) {
    for (let x = 0; x < CELLS; x++) if (rand() < 0.5) px(ctx, x, y, '#2a1b11');
  }
  speckle(ctx, rand, '#6c4f33', 16, 12);
}

function paintRootTop(ctx, rand) {
  field(ctx, rand, '#4d361f', 20);
  for (let y = 0; y < CELLS; y++) {
    for (let x = 0; x < CELLS; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (Math.floor(d * 1.6) % 3 === 0) px(ctx, x, y, '#6d5233');
      if (d < 2.2) px(ctx, x, y, '#33240f');
    }
  }
  speckle(ctx, rand, '#7b5c3c', 12, 10);
}

function paintSkyglass(ctx, rand) {
  field(ctx, rand, '#2a9fa9', 20, [{ chance: 0.1, color: '#1d7681', variance: 12 }]);
  // Cut facets: diagonal bright shards.
  for (let i = 0; i < 5; i++) {
    const x0 = (rand() * CELLS) | 0;
    const y0 = (rand() * CELLS) | 0;
    const len = 3 + ((rand() * 5) | 0);
    for (let j = 0; j < len; j++) {
      const x = x0 + j;
      const y = y0 - j;
      if (x >= 0 && x < CELLS && y >= 0 && y < CELLS) {
        px(ctx, x, y, '#7df7fb');
        if (x + 1 < CELLS) px(ctx, x + 1, y, '#2fb8c4');
      }
    }
  }
  // Dark fracture lines.
  for (let i = 0; i < 4; i++) {
    let x = (rand() * CELLS) | 0;
    let y = (rand() * CELLS) | 0;
    for (let j = 0; j < 8; j++) {
      if (x >= 0 && x < CELLS && y >= 0 && y < CELLS) px(ctx, x, y, '#135c68');
      x += rand() < 0.5 ? 1 : -1;
      y += 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    px(ctx, (rand() * CELLS) | 0, (rand() * CELLS) | 0, '#e8ffff');
  }
}

function paintEmber(ctx, rand) {
  field(ctx, rand, '#3a1812', 16);
  // Magma cracks.
  for (let i = 0; i < 6; i++) {
    let x = (rand() * CELLS) | 0;
    let y = (rand() * CELLS) | 0;
    const len = 4 + ((rand() * 7) | 0);
    for (let j = 0; j < len; j++) {
      if (x >= 0 && x < CELLS && y >= 0 && y < CELLS) {
        px(ctx, x, y, rand() < 0.35 ? '#ffd08a' : '#ff7a2a');
        if (rand() < 0.4 && x + 1 < CELLS) px(ctx, x + 1, y, '#a33215');
      }
      x += rand() < 0.5 ? 1 : -1;
      y += rand() < 0.45 ? 1 : 0;
    }
  }
  speckle(ctx, rand, '#ff9a45', 10, 20);
  speckle(ctx, rand, '#1a0908', 24, 6);
}

function paintCloud(ctx, rand) {
  field(ctx, rand, '#dde4e2', 12, [{ chance: 0.12, color: '#c9d3d0', variance: 8 }]);
  for (let i = 0; i < 10; i++) {
    const x = (rand() * CELLS) | 0;
    const y = (rand() * CELLS) | 0;
    px(ctx, x, y, '#f6faf8');
    px(ctx, Math.min(CELLS - 1, x + 1), y, '#eef4f1');
    px(ctx, x, Math.min(CELLS - 1, y + 1), '#c3cecb');
  }
  speckle(ctx, rand, '#b9c6c2', 14, 6);
}

function paintHangleaf(ctx, rand) {
  field(ctx, rand, '#27422a', 20);
  // Central leaf ribs.
  for (let i = 0; i < 6; i++) {
    let x = (rand() * CELLS) | 0;
    for (let y = 0; y < CELLS; y++) {
      if (rand() < 0.8) px(ctx, x, y, shade('#3f6b40', (rand() - 0.5) * 20));
      if (rand() < 0.3) px(ctx, Math.min(CELLS - 1, x + 1), y, '#1d3320');
      if (rand() < 0.2) x = Math.max(0, Math.min(CELLS - 1, x + (rand() < 0.5 ? -1 : 1)));
    }
  }
  for (let i = 0; i < 12; i++) {
    px(ctx, (rand() * CELLS) | 0, (rand() * CELLS) | 0, '#5f8c52');
  }
  speckle(ctx, rand, '#182b1c', 20, 8);
}

const PAINTERS = {
  [TILE.DUSK_TOP]: paintDuskTop,
  [TILE.DUSK_SIDE]: paintDuskSide,
  [TILE.SLATE]: paintSlate,
  [TILE.LUMENMOSS]: paintLumenmoss,
  [TILE.ROOT_SIDE]: paintRootSide,
  [TILE.ROOT_TOP]: paintRootTop,
  [TILE.SKYGLASS]: paintSkyglass,
  [TILE.EMBER]: paintEmber,
  [TILE.CLOUD]: paintCloud,
  [TILE.HANGLEAF]: paintHangleaf,
  [TILE.SLATE_VEIN]: paintSlateVein,
  [TILE.DUSK_ROOT]: paintDuskRoot,
};

/**
 * Paint the atlas. Returns an offscreen canvas ready for texImage2D.
 */
export function createAtlasCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_PIXELS;
  canvas.height = ATLAS_PIXELS;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#1a1d22';
  ctx.fillRect(0, 0, ATLAS_PIXELS, ATLAS_PIXELS);

  for (const key of Object.keys(PAINTERS)) {
    const tile = Number(key);
    const col = tile % ATLAS_GRID;
    const row = Math.floor(tile / ATLAS_GRID);
    ctx.save();
    ctx.beginPath();
    ctx.rect(col * TILE_PIXELS, row * TILE_PIXELS, TILE_PIXELS, TILE_PIXELS);
    ctx.clip();
    ctx.translate(col * TILE_PIXELS, row * TILE_PIXELS);
    PAINTERS[key](ctx, mulberry32(0x9e3779b9 ^ (tile * 2654435761)));
    ctx.restore();
  }

  return canvas;
}
