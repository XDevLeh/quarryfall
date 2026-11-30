/**
 * Quarryfall — the floating island.
 *
 * The island is a chunked voxel volume (16^3 chunks) hanging in the sky.
 * Its underside is the playable surface: the generator lays Duskloam along
 * the bottom skin, Pale Slate / Rootwood / Lumenmoss / Emberstone inside,
 * Cloudstone on the crown, and Hangleaf dangling beneath.
 *
 * Eight Skyglass shards are buried inside the rock. Mining one flips
 * gravity for a few seconds (the game loop watches for `shard` results).
 *
 * Stability: mining lowers it, placing raises it. It never regenerates
 * on its own.
 */

import {
  B,
  CHUNK_MIN,
  CHUNK_MAX,
  CHUNK_SIZE,
  CHUNK_VOLUME,
  WORLD_HEIGHT,
  ISLAND_RADIUS,
  ISLAND_BASE_Y,
  PHYS,
  STABILITY,
} from './config.js';
import { makeNoise } from './noise.js';

const CS = CHUNK_SIZE;

export function blockKey(x, y, z) {
  return `${x},${y},${z}`;
}

function chunkKey(cx, cy, cz) {
  return `${cx},${cy},${cz}`;
}

export class World {
  constructor(seed = 1) {
    this.seed = seed | 0;
    this.noise = makeNoise(this.seed);

    /** @type {Map<string, {cx:number,cy:number,cz:number,data:Uint8Array}>} */
    this.chunks = new Map();
    /** Player edits, keyed by blockKey, for save/load. */
    this.modified = new Map();
    /** Unbroken shards: key -> {x,y,z}. */
    this.shardMap = new Map();
    /** Found shard keys. */
    this.shardFound = new Set();

    this.stability = STABILITY.max;
    this.blocksMined = 0;
    this.blocksPlaced = 0;
    this.generated = false;

    this.spawn = { x: 0.5, y: 0, z: 0.5 };
    this.spawnFeetY = 0;

    this.listeners = new Set();
  }

  // -------------------------------------------------------------------------
  // Generation
  // -------------------------------------------------------------------------

  /**
   * Describe the island column at (x, z).
   * Returns null when the column is outside the island footprint.
   */
  columnAt(x, z) {
    const n = this.noise;
    const warp = (n.fbm2(x * 0.028 + 3.1, z * 0.028 - 7.7, 3) - 0.5) * 0.34;
    const d = Math.hypot(x / ISLAND_RADIUS, z / ISLAND_RADIUS) + warp;
    if (d >= 0.995) return null;

    const t = Math.max(0, 1 - d);
    const bottom =
      ISLAND_BASE_Y + (n.fbm2(x * 0.055 + 11.2, z * 0.055 - 4.4, 4) - 0.5) * 7.5;
    const thickness =
      2.5 +
      22 * Math.pow(t, 0.6) +
      (n.fbm2(x * 0.06 - 8.8, z * 0.06 + 2.5, 3) - 0.5) * 5;
    const top = Math.min(WORLD_HEIGHT - 3, bottom + Math.max(1.6, thickness));
    return { bottom, top, d };
  }

  *generateSteps() {
    const rows = CHUNK_MAX - CHUNK_MIN + 1;
    const totalRows = rows * CS;
    let done = 0;
    for (let z = CHUNK_MIN * CS; z <= CHUNK_MAX * CS + (CS - 1); z++) {
      for (let x = CHUNK_MIN * CS; x <= CHUNK_MAX * CS + (CS - 1); x++) {
        this.generateColumn(x, z);
      }
      done++;
      if ((done & 3) === 0) yield done / totalRows;
    }
    this.placeShards();
    this.prepareSpawn();
    this.generated = true;
    yield 1;
  }

  generateColumn(x, z) {
    const col = this.columnAt(x, z);
    if (!col) return;
    const n = this.noise;
    const bottom = Math.ceil(col.bottom);
    const top = Math.floor(col.top);

    for (let y = bottom; y <= top; y++) {
      const depth = y - bottom;

      // Caves: keep the skin and the crown intact.
      if (depth >= 2 && y < top - 1) {
        const cave = n.fbm3(x * 0.085 + 5.5, y * 0.1 - 2.2, z * 0.085 + 9.1, 3);
        if (cave > 0.635) continue;
      }

      let id;
      if (y >= top - 1) {
        id = B.CLOUDSTONE;
      } else if (depth <= 1) {
        id = B.DUSKLOAM;
      } else {
        id = B.PALE_SLATE;
        const vein = n.fbm3(x * 0.14 + 40.5, y * 0.13, z * 0.14 - 20.5, 2);
        if (vein > 0.665) {
          id = B.ROOTWOOD;
        } else if (depth < 7) {
          const lume = n.fbm3(x * 0.19 - 9.3, y * 0.21 + 3.4, z * 0.19 + 5.8, 2);
          if (lume > 0.68) id = B.LUMENMOSS;
        } else if (depth > 8) {
          const ember = n.fbm3(x * 0.17 + 13.2, y * 0.17 - 7.6, z * 0.17 + 31.4, 2);
          if (ember > 0.7) id = B.EMBERSTONE;
        }
      }
      this.setGenerated(x, y, z, id);
    }

    // Hangleaf dangles downward into the sky from the underside skin.
    if (this.getBlock(x, bottom, z) === B.DUSKLOAM && n.rand(x, z, 71) > 0.8) {
      const len = 1 + Math.floor(n.rand(x, z, 97) * 3);
      for (let i = 1; i <= len; i++) {
        const yy = bottom - i;
        if (yy < 1) break;
        if (this.getBlock(x, yy, z) !== 0) break;
        this.setGenerated(x, yy, z, B.HANGLEAF);
      }
    }
  }

  placeShards() {
    const n = this.noise;
    let placed = 0;
    for (let attempt = 0; placed < 8 && attempt < 96; attempt++) {
      const angle =
        (placed / 8) * Math.PI * 2 + 0.4 + (n.rand(attempt, 3.1) - 0.5) * 0.75;
      const radius = 10 + n.rand(attempt, 8.7) * 29;
      const x = Math.round(Math.cos(angle) * radius);
      const z = Math.round(Math.sin(angle) * radius);
      const col = this.columnAt(x, z);
      if (!col) continue;

      let y = Math.ceil(col.bottom);
      for (let guard = 0; guard < 10 && y < WORLD_HEIGHT - 2; guard++) {
        if (this.getBlock(x, y, z) !== 0) break;
        y++;
      }
      const yy = y + 1 + Math.floor(n.rand(attempt, 17.3) * 3);
      if (yy >= WORLD_HEIGHT - 1) continue;
      // Must be properly buried in rock, not floating in a cave mouth.
      if (this.getBlock(x, yy, z) === 0) continue;

      const key = blockKey(x, yy, z);
      if (this.shardMap.has(key)) continue;
      this.setGenerated(x, yy, z, B.SKYGLASS);
      this.shardMap.set(key, { x, y: yy, z });
      placed++;
    }
    this.shardCount = placed;
  }

  prepareSpawn() {
    const col = this.columnAt(0, 0);
    const bottom = col ? Math.ceil(col.bottom) : ISLAND_BASE_Y;
    this.spawnFeetY = bottom;
    this.spawn = {
      x: 0.5,
      y: bottom - PHYS.halfHeight - 0.02,
      z: 0.5,
    };

    // Clear any hanging growth right above the landing spot.
    for (let dx = -4; dx <= 4; dx++) {
      for (let dz = -4; dz <= 4; dz++) {
        for (let dy = 1; dy <= 9; dy++) {
          const y = bottom - dy;
          if (y < 1) continue;
          if (this.getBlock(dx, y, dz) === B.HANGLEAF) this.setGenerated(dx, y, dz, 0);
        }
      }
    }
    // Guarantee a floor: patch any cave opening in the landing pad.
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (this.getBlock(dx, bottom, dz) === 0) this.setGenerated(dx, bottom, dz, B.DUSKLOAM);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Block access
  // -------------------------------------------------------------------------

  getBlock(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const cx = Math.floor(x / CS);
    const cz = Math.floor(z / CS);
    if (cx < CHUNK_MIN || cx > CHUNK_MAX || cz < CHUNK_MIN || cz > CHUNK_MAX) return 0;
    const cy = Math.floor(y / CS);
    const chunk = this.chunks.get(chunkKey(cx, cy, cz));
    if (!chunk) return 0;
    const lx = x - cx * CS;
    const ly = y - cy * CS;
    const lz = z - cz * CS;
    return chunk.data[lx + CS * (lz + CS * ly)];
  }

  isSolid(x, y, z) {
    return this.getBlock(x, y, z) !== 0;
  }

  getChunk(cx, cy, cz) {
    return this.chunks.get(chunkKey(cx, cy, cz));
  }

  ensureChunk(cx, cy, cz) {
    const key = chunkKey(cx, cy, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = { cx, cy, cz, data: new Uint8Array(CHUNK_VOLUME) };
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  setBlock(x, y, z, id, record = true) {
    if (y < 0 || y >= WORLD_HEIGHT) return false;
    const cx = Math.floor(x / CS);
    const cz = Math.floor(z / CS);
    if (cx < CHUNK_MIN || cx > CHUNK_MAX || cz < CHUNK_MIN || cz > CHUNK_MAX) return false;
    const cy = Math.floor(y / CS);
    if (cy < 0 || cy >= WORLD_HEIGHT / CS) return false;

    let chunk = this.chunks.get(chunkKey(cx, cy, cz));
    if (!chunk) {
      if (id === 0) return false;
      chunk = this.ensureChunk(cx, cy, cz);
    }

    const lx = x - cx * CS;
    const ly = y - cy * CS;
    const lz = z - cz * CS;
    const index = lx + CS * (lz + CS * ly);
    if (chunk.data[index] === id) return false;
    chunk.data[index] = id;

    if (record) {
      this.modified.set(blockKey(x, y, z), id);
      this.emitChange(x, y, z);
    }
    return true;
  }

  /** Internal generator write: no dirty events, no save bookkeeping. */
  setGenerated(x, y, z, id) {
    this.setBlock(x, y, z, id, false);
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emitChange(x, y, z) {
    for (const fn of this.listeners) fn(x, y, z);
  }

  // -------------------------------------------------------------------------
  // Mining, placing, stability
  // -------------------------------------------------------------------------

  mineBlock(x, y, z) {
    const id = this.getBlock(x, y, z);
    if (id === 0) return null;

    const key = blockKey(x, y, z);
    const shard = this.shardMap.has(key);

    this.setBlock(x, y, z, 0, true);
    this.blocksMined++;

    const cost = shard ? STABILITY.shardMineCost : STABILITY.mineCost;
    this.stability = Math.max(0, this.stability - cost);

    if (shard) {
      this.shardMap.delete(key);
      this.shardFound.add(key);
    }

    return {
      id,
      shard,
      stability: this.stability,
      shardCount: this.shardFound.size,
    };
  }

  placeBlock(x, y, z, id) {
    if (!id) return false;
    if (this.getBlock(x, y, z) !== 0) return false;
    if (!this.setBlock(x, y, z, id, true)) return false;

    this.blocksPlaced++;
    this.stability = Math.min(STABILITY.max, this.stability + STABILITY.placeGain);
    return true;
  }

  /** Distance to the closest unbroken shard, or -1 when all are found. */
  nearestShardDistance(px, py, pz) {
    let best = -1;
    for (const s of this.shardMap.values()) {
      const d = Math.hypot(s.x + 0.5 - px, s.y + 0.5 - py, s.z + 0.5 - pz);
      if (best < 0 || d < best) best = d;
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Save support
  // -------------------------------------------------------------------------

  serialize() {
    return {
      seed: this.seed,
      stability: this.stability,
      blocksMined: this.blocksMined,
      blocksPlaced: this.blocksPlaced,
      found: [...this.shardFound],
      modified: [...this.modified.entries()],
    };
  }

  applySave(state) {
    if (!state) return;
    if (Array.isArray(state.modified)) {
      for (const entry of state.modified) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [key, id] = entry;
        const parts = String(key).split(',');
        if (parts.length !== 3) continue;
        const x = parseInt(parts[0], 10);
        const y = parseInt(parts[1], 10);
        const z = parseInt(parts[2], 10);
        if (!Number.isFinite(x + y + z)) continue;
        this.setBlock(x, y, z, id, false);
        this.modified.set(key, id);
      }
    }
    if (Array.isArray(state.found)) {
      for (const key of state.found) {
        this.shardFound.add(key);
        this.shardMap.delete(key);
      }
    }
    if (typeof state.stability === 'number') {
      this.stability = Math.max(0, Math.min(STABILITY.max, state.stability));
    }
    if (typeof state.blocksMined === 'number') this.blocksMined = state.blocksMined;
    if (typeof state.blocksPlaced === 'number') this.blocksPlaced = state.blocksPlaced;
  }
}
