/**
 * Quarryfall — constants, block catalogue and tuning knobs.
 *
 * Data only: no imports, no side effects. Everything the rest of the
 * engine needs to agree on lives here.
 */

// ---------------------------------------------------------------------------
// World geometry
// ---------------------------------------------------------------------------

/** Side length of a cubic chunk, in blocks. */
export const CHUNK_SIZE = 16;
/** Blocks per chunk (16^3). */
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE;
/** Vertical block count of the world (4 chunks). */
export const WORLD_HEIGHT = 64;

/** Chunk column range. 8 x 8 columns of 16^3 chunks => 128 x 128 x 64 world. */
export const CHUNK_MIN = -4;
export const CHUNK_MAX = 3;
export const WORLD_MIN = CHUNK_MIN * CHUNK_SIZE; // -64
export const WORLD_MAX = (CHUNK_MAX + 1) * CHUNK_SIZE - 1; // 63

/** Rough radius of the island, in blocks. */
export const ISLAND_RADIUS = 46;
/** Height the underside of the island hovers around. */
export const ISLAND_BASE_Y = 32;

// ---------------------------------------------------------------------------
// Texture atlas
// ---------------------------------------------------------------------------

export const ATLAS_GRID = 8; // 8 x 8 tiles
export const TILE_PIXELS = 32;
export const ATLAS_PIXELS = ATLAS_GRID * TILE_PIXELS;

/** Tile slots inside the atlas. Keep in sync with textures.js. */
export const TILE = Object.freeze({
  DUSK_TOP: 0,
  DUSK_SIDE: 1,
  SLATE: 2,
  LUMENMOSS: 3,
  ROOT_SIDE: 4,
  ROOT_TOP: 5,
  SKYGLASS: 6,
  EMBER: 7,
  CLOUD: 8,
  HANGLEAF: 9,
  SLATE_VEIN: 10,
  DUSK_ROOT: 11,
});

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export const B = Object.freeze({
  AIR: 0,
  DUSKLOAM: 1,
  PALE_SLATE: 2,
  LUMENMOSS: 3,
  ROOTWOOD: 4,
  SKYGLASS: 5,
  EMBERSTONE: 6,
  CLOUDSTONE: 7,
  HANGLEAF: 8,
});

/** Block definitions indexed by id. */
export const BLOCKS = Object.create(null);

function defineBlock(id, key, name, topTile, sideTile, bottomTile, opts = {}) {
  BLOCKS[id] = {
    id,
    key,
    name,
    tiles: { top: topTile, side: sideTile, bottom: bottomTile },
    solid: opts.solid !== false,
    glow: opts.glow || 0,
    glowColor: opts.glowColor || [0, 0, 0],
    swatch: opts.swatch || '#888888',
    footstep: opts.footstep || 'stone',
    hardness: opts.hardness === undefined ? 1 : opts.hardness,
  };
}

defineBlock(B.DUSKLOAM, 'duskloam', 'Duskloam', TILE.DUSK_TOP, TILE.DUSK_SIDE, TILE.DUSK_ROOT, {
  swatch: '#6b4b32',
  footstep: 'soil',
});
defineBlock(B.PALE_SLATE, 'pale_slate', 'Pale Slate', TILE.SLATE, TILE.SLATE, TILE.SLATE_VEIN, {
  swatch: '#8d8f87',
  footstep: 'stone',
});
defineBlock(B.LUMENMOSS, 'lumenmoss', 'Lumenmoss', TILE.LUMENMOSS, TILE.LUMENMOSS, TILE.LUMENMOSS, {
  swatch: '#6ee06a',
  glow: 0.95,
  glowColor: [0.42, 0.95, 0.44],
  footstep: 'moss',
});
defineBlock(B.ROOTWOOD, 'rootwood', 'Rootwood', TILE.ROOT_TOP, TILE.ROOT_SIDE, TILE.ROOT_TOP, {
  swatch: '#5a3b26',
  footstep: 'wood',
});
defineBlock(B.SKYGLASS, 'skyglass', 'Skyglass', TILE.SKYGLASS, TILE.SKYGLASS, TILE.SKYGLASS, {
  swatch: '#59e6ea',
  glow: 1.0,
  glowColor: [0.35, 0.95, 1.0],
  footstep: 'glass',
  hardness: 1.6,
});
defineBlock(B.EMBERSTONE, 'emberstone', 'Emberstone', TILE.EMBER, TILE.EMBER, TILE.EMBER, {
  swatch: '#d85a2a',
  glow: 0.82,
  glowColor: [1.0, 0.47, 0.16],
  footstep: 'stone',
});
defineBlock(B.CLOUDSTONE, 'cloudstone', 'Cloudstone', TILE.CLOUD, TILE.CLOUD, TILE.CLOUD, {
  swatch: '#e6ebe8',
  footstep: 'stone',
});
defineBlock(B.HANGLEAF, 'hangleaf', 'Hangleaf', TILE.HANGLEAF, TILE.HANGLEAF, TILE.HANGLEAF, {
  swatch: '#2c4a2e',
  footstep: 'leaf',
});

/** Hotbar order (ids). Ten slots; keys 1-9 and 0. */
export const HOTBAR = [
  B.DUSKLOAM,
  B.PALE_SLATE,
  B.CLOUDSTONE,
  B.LUMENMOSS,
  B.ROOTWOOD,
  B.EMBERSTONE,
  B.SKYGLASS,
  B.HANGLEAF,
];

/** Emissive light multiplier by block id (0 if none). */
export const BLOCK_GLOW = new Float32Array(16);
for (let i = 1; i < 16; i++) {
  BLOCK_GLOW[i] = BLOCKS[i] ? BLOCKS[i].glow : 0;
}

// ---------------------------------------------------------------------------
// Player physics
// ---------------------------------------------------------------------------

export const PHYS = {
  gravity: 24,
  jumpSpeed: 8.4,
  walkSpeed: 4.7,
  sprintSpeed: 7.9,
  groundAccel: 40,
  airAccel: 11,
  friction: 14,
  maxFallSpeed: 30,
  halfWidth: 0.3,
  halfHeight: 0.85,
  eyeOffset: 0.56,
  reach: 6.2,
  mouseSensitivity: 0.0022,
  /** Radians per second the camera rolls to the new gravity up-vector. */
  rollSpeed: 5.2,
  /** Maximum pitch in radians. */
  maxPitch: 1.53,
  jumpBuffer: 0.12,
};

/** Gravity sign +1 means inverted gravity (pulls toward +Y). */
export const GRAVITY_UP = 1;
export const GRAVITY_DOWN = -1;

/** Seconds gravity stays flipped after a Skyglass shard breaks. */
export const FLIP_DURATION = 6.5;

// ---------------------------------------------------------------------------
// Island stability
// ---------------------------------------------------------------------------

export const STABILITY = {
  max: 100,
  mineCost: 0.7,
  placeGain: 0.55,
  shardMineCost: 2.5,
  warn: 45,
  critical: 18,
  /** Camera shake amplitude at critical stability. */
  shake: 0.05,
};

// ---------------------------------------------------------------------------
// Interaction / presentation
// ---------------------------------------------------------------------------

export const MINE_COOLDOWN = 0.16;
export const PLACE_COOLDOWN = 0.2;
export const SAVE_INTERVAL = 8;
export const SAVE_VERSION = 1;
export const SAVE_KEY = 'quarryfall.save.v1';

export const FOG_NEAR = 30;
export const FOG_FAR = 116;

export const SKY = {
  zenith: [0.09, 0.12, 0.26],
  horizon: [0.55, 0.66, 0.86],
  abyss: [0.52, 0.90, 0.88],
  abyssDeep: [0.09, 0.32, 0.42],
  fog: [0.66, 0.85, 0.87],
  sun: [1.0, 0.95, 0.78],
  sunDir: [-0.38, -0.52, -0.76],
};

/** Directional face light. The sky is below the island, so -Y faces glow. */
export const FACE_LIGHT = {
  px: 1.08,
  nx: 1.02,
  py: 0.86,
  ny: 1.34,
  pz: 1.12,
  nz: 1.06,
};
