/**
 * Quarryfall — entrypoint.
 *
 * Boots the WebGL2 renderer, builds the island in the background, wires
 * input to the player, streams chunk remeshes, particles, audio cues and
 * localStorage saves, then runs the frame loop.
 */

import {
  BLOCKS,
  CHUNK_MAX,
  CHUNK_MIN,
  CHUNK_SIZE,
  HOTBAR,
  MINE_COOLDOWN,
  PHYS,
  PLACE_COOLDOWN,
  SAVE_INTERVAL,
  STABILITY,
} from './config.js';
import { World } from './world.js';
import { buildChunkMesh } from './mesher.js';
import { Renderer } from './renderer.js';
import { Player } from './player.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { AudioEngine } from './audio.js';
import { saveGame, loadGame, clearSave, hasSave, saveAgeLabel } from './save.js';

const canvas = document.getElementById('view');
const audio = new AudioEngine();

const ui = new UI({
  start: (fresh) => startGame(fresh),
  resume: () => resumeGame(),
  newWorld: () => {
    clearSave();
    window.location.reload();
  },
});

let renderer = null;
let input = null;
let world = null;
let player = null;
let state = 'title';
let lastTime = 0;
let elapsed = 0;
let selected = 0;
let mineCooldown = 0;
let placeCooldown = 0;
let saveTimer = 0;
let pulseTimer = 0;
let stepTimer = 0;
let ambientTimer = 0;
let fpsAccum = 0;
let fpsFrames = 0;
let warnedWarn = false;
let warnedCritical = false;
let wasFlipped = false;
let particles = [];
const dirty = new Set();

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function boot() {
  try {
    renderer = new Renderer(canvas);
  } catch (err) {
    console.error(err);
    ui.showError(err && err.message ? err.message : String(err));
    return;
  }

  input = new Input(canvas, {
    onLockChange(locked) {
      if (!locked && state === 'playing') pauseGame();
    },
    onEscape() {
      if (state === 'playing') pauseGame();
    },
  });

  const save = loadGame();
  ui.setSaveNote(
    save ? `Island found · saved ${saveAgeLabel(save)}` : 'No save yet — a fresh island waits.',
  );
  ui.show('title');
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------------------
// Game lifecycle
// ---------------------------------------------------------------------------

async function startGame(fresh) {
  if (state === 'loading') return;
  state = 'loading';
  ui.show('loading');
  ui.setLoading(0.02, 'Listening for the island…');

  // Audio and pointer lock must be requested inside the click gesture.
  audio.init();
  audio.resume();
  input.enabled = false;
  input.requestPointerLock();

  const save = fresh ? null : loadGame();
  if (fresh) clearSave();

  await nextFrame();

  const seed = save && save.world ? save.world.seed : (Math.random() * 1e9) | 0;
  world = new World(seed);
  particles = [];
  dirty.clear();
  renderer.clearChunks();
  selected = save && Number.isFinite(save.selected) ? save.selected : 0;

  for (const progress of world.generateSteps()) {
    ui.setLoading(progress * 0.4, 'Sculpting the underside…');
    await nextFrame();
  }
  if (save && save.world) world.applySave(save.world);

  const chunks = [...world.chunks.values()];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const key = `${c.cx},${c.cy},${c.cz}`;
    renderer.uploadChunk(key, buildChunkMesh(world, c.cx, c.cy, c.cz));
    if ((i & 3) === 0) {
      ui.setLoading(0.4 + (i / Math.max(1, chunks.length)) * 0.58, 'Lifting the rock into place…');
      await nextFrame();
    }
  }

  player = new Player(world);
  if (save && save.player) player.restore(save.player);
  if (save && Number.isFinite(save.elapsed)) elapsed = save.elapsed;

  world.onChange(handleBlockChange);

  ui.setLoading(1, 'Ready');
  ui.setStability(world.stability);
  ui.setShards(world.shardFound.size, 8);
  ui.setSelected(selected);
  ui.setGravity(false);
  ui.setShardPulse(world.nearestShardDistance(player.pos.x, player.pos.y, player.pos.z), world.shardMap.size === 0);
  warnedWarn = world.stability <= STABILITY.warn;
  warnedCritical = world.stability <= STABILITY.critical;
  wasFlipped = false;

  saveTimer = 0;
  stepTimer = 0;
  pulseTimer = 0;
  ambientTimer = 0;
  mineCooldown = 0;
  placeCooldown = 0;
  lastTime = 0;

  state = 'playing';
  input.enabled = true;
  ui.show('game');

  if (!save) {
    ui.toast('You are standing on the ceiling. Jump to fall away from the rock.', 'info');
    ui.toast('Eight Skyglass shards are buried in the island.', 'shard');
  } else {
    ui.toast('Island restored.', 'info');
  }

  await nextFrame();
  ensurePointerLock();
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  input.enabled = false;
  input.exitPointerLock();
  ui.show('pause');
  saveNow();
}

function resumeGame() {
  if (state !== 'paused') return;
  audio.resume();
  state = 'playing';
  input.enabled = true;
  ui.show('game');
  lastTime = 0;
  ensurePointerLock();
}

function ensurePointerLock() {
  input.requestPointerLock();
  window.setTimeout(() => {
    if (state === 'playing' && !input.locked) pauseGame();
  }, 900);
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------

function loop(now) {
  requestAnimationFrame(loop);

  if (!lastTime) lastTime = now;
  let dt = (now - lastTime) / 1000;
  lastTime = now;
  if (!Number.isFinite(dt) || dt <= 0) dt = 1 / 60;
  if (dt > 0.05) dt = 0.05;

  if (state === 'playing' && player) update(dt);
  if (renderer && player) draw(now / 1000);

  if (input) input.endFrame();

  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum >= 0.5) {
    ui.setFps(fpsFrames / fpsAccum);
    fpsAccum = 0;
    fpsFrames = 0;
  }
}

function draw(time) {
  const camera = player.getCamera(time);
  const t = player.target;
  renderer.render({
    camera,
    particles,
    highlight: t ? { x: t.x, y: t.y, z: t.z } : null,
    time,
  });
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

function update(dt) {
  elapsed += dt;

  const mouse = input.consumeMouse();
  if (mouse.dx !== 0 || mouse.dy !== 0) player.look(mouse.dx, mouse.dy);

  for (let i = 0; i < HOTBAR.length; i++) {
    if (input.wasPressed(`Digit${i + 1}`)) selectSlot(i);
  }
  const wheel = input.consumeWheel();
  if (wheel !== 0) selectSlot(selected + wheel);
  if (input.wasPressed('KeyM')) {
    audio.setMuted(!audio.muted);
    ui.toast(audio.muted ? 'Sound muted.' : 'Sound on.', 'info');
  }

  player.update(dt, input);

  mineCooldown = Math.max(0, mineCooldown - dt);
  placeCooldown = Math.max(0, placeCooldown - dt);
  if (input.mouseHeld(0) && mineCooldown === 0) tryMine();
  if (input.mouseHeld(2) && placeCooldown === 0) tryPlace();

  updateParticles(dt);
  updateAmbience(dt);
  flushDirty();

  // HUD.
  ui.setTarget(player.target ? BLOCKS[player.target.id].name : '');
  ui.setStability(world.stability);
  ui.setShards(world.shardFound.size, 8);
  const flipped = player.gravitySign < 0;
  ui.setGravity(flipped, player.flipTimer);

  pulseTimer -= dt;
  if (pulseTimer <= 0) {
    pulseTimer = 0.35;
    ui.setShardPulse(
      world.nearestShardDistance(player.pos.x, player.pos.y, player.pos.z),
      world.shardMap.size === 0,
    );
  }

  // Low stability rattles the camera.
  player.shake =
    world.stability < STABILITY.critical
      ? STABILITY.shake * (1 - world.stability / STABILITY.critical)
      : 0;

  if (wasFlipped && !flipped) {
    audio.gravityReturn();
    ui.toast('Gravity remembers the island.', 'info');
  }
  wasFlipped = flipped;

  if (world.stability <= STABILITY.warn && !warnedWarn) {
    warnedWarn = true;
    ui.toast('The island is loosening. Place blocks to steady it.', 'warn');
  } else if (world.stability > STABILITY.warn) {
    warnedWarn = false;
  }

  if (world.stability <= STABILITY.critical && !warnedCritical) {
    warnedCritical = true;
    ui.toast('Rock is shedding from the underside.', 'danger');
  } else if (world.stability > STABILITY.critical) {
    warnedCritical = false;
  }

  // Footsteps.
  if (player.onGround && player.speed > 1.2) {
    stepTimer -= dt * (player.speed / PHYS.walkSpeed);
    if (stepTimer <= 0) {
      stepTimer = 0.42;
      audio.step(footstepBelow());
      spawnFootDust();
    }
  } else {
    stepTimer = Math.min(stepTimer, 0.05);
  }

  saveTimer += dt;
  if (saveTimer >= SAVE_INTERVAL) {
    saveTimer = 0;
    saveNow();
  }
}

function selectSlot(index) {
  const count = HOTBAR.length;
  const next = ((index % count) + count) % count;
  if (next === selected) return;
  selected = next;
  ui.setSelected(selected);
  audio.ui();
}

function tryMine() {
  const t = player.target;
  if (!t) return;
  const result = world.mineBlock(t.x, t.y, t.z);
  if (!result) return;

  mineCooldown = MINE_COOLDOWN;
  const def = BLOCKS[result.id];
  audio.mine(def ? def.footstep : 'stone');
  spawnBlockBurst(t.x, t.y, t.z, result.id);

  if (result.shard) {
    player.flipGravity();
    audio.shard();
    spawnShardBurst(t.x, t.y, t.z);
    ui.toast(`Skyglass shard ${result.shardCount}/8 — gravity lets go.`, 'shard');
    ui.setShards(result.shardCount, 8);
    if (result.shardCount >= 8) {
      ui.toast('All eight shards found. The island is yours.', 'shard');
    }
    saveNow();
  }
}

function tryPlace() {
  const t = player.target;
  if (!t) return;
  const bx = t.x + t.nx;
  const by = t.y + t.ny;
  const bz = t.z + t.nz;
  if (world.getBlock(bx, by, bz) !== 0) return;
  if (player.blockIntersectsPlayer(bx, by, bz)) return;

  const id = HOTBAR[selected];
  if (!world.placeBlock(bx, by, bz, id)) return;

  placeCooldown = PLACE_COOLDOWN;
  const def = BLOCKS[id];
  audio.place(def ? def.footstep : 'stone');
  spawnPlaceBurst(bx, by, bz, id);
}

// ---------------------------------------------------------------------------
// Chunk remeshing
// ---------------------------------------------------------------------------

function handleBlockChange(x, y, z) {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const cz = Math.floor(z / CHUNK_SIZE);
  const lx = x - cx * CHUNK_SIZE;
  const ly = y - cy * CHUNK_SIZE;
  const lz = z - cz * CHUNK_SIZE;

  const bx = lx === 0 ? -1 : lx === CHUNK_SIZE - 1 ? 1 : 0;
  const by = ly === 0 ? -1 : ly === CHUNK_SIZE - 1 ? 1 : 0;
  const bz = lz === 0 ? -1 : lz === CHUNK_SIZE - 1 ? 1 : 0;

  for (let dx = -1; dx <= 1; dx++) {
    if (dx !== 0 && dx !== bx) continue;
    for (let dy = -1; dy <= 1; dy++) {
      if (dy !== 0 && dy !== by) continue;
      for (let dz = -1; dz <= 1; dz++) {
        if (dz !== 0 && dz !== bz) continue;
        const ncx = cx + dx;
        const ncy = cy + dy;
        const ncz = cz + dz;
        if (ncx < CHUNK_MIN || ncx > CHUNK_MAX || ncz < CHUNK_MIN || ncz > CHUNK_MAX) continue;
        if (ncy < 0 || ncy >= 4) continue;
        dirty.add(`${ncx},${ncy},${ncz}`);
      }
    }
  }
}

function flushDirty() {
  if (dirty.size === 0) return;
  let budget = 3;
  for (const key of dirty) {
    if (budget-- <= 0) break;
    dirty.delete(key);
    const [cx, cy, cz] = key.split(',').map(Number);
    renderer.uploadChunk(key, buildChunkMesh(world, cx, cy, cz));
  }
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

function addParticle(p) {
  if (particles.length >= 900) return;
  p.maxLife = p.life;
  p.size0 = p.size;
  p.a = p.alpha0 === undefined ? 1 : p.alpha0;
  particles.push(p);
}

function updateParticles(dt) {
  let write = 0;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) continue;
    p.vy += p.gravity * dt;
    p.vx *= 1 - p.drag * dt;
    p.vy *= 1 - p.drag * dt;
    p.vz *= 1 - p.drag * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    const t = p.life / p.maxLife;
    p.a = Math.min(1, t * 2.2) * p.alpha0;
    p.size = p.size0 * (0.45 + 0.55 * t);
    particles[write++] = p;
  }
  particles.length = write;
}

function hexToUnit(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function blockColor(id) {
  const def = BLOCKS[id];
  if (!def) return [0.8, 0.8, 0.75];
  if (def.glow > 0) return def.glowColor;
  return hexToUnit(def.swatch);
}

function spawnBlockBurst(x, y, z, id) {
  const [r, g, b] = blockColor(id);
  const glow = BLOCKS[id] ? BLOCKS[id].glow : 0;
  for (let i = 0; i < 16; i++) {
    const speed = 1.2 + Math.random() * 2.6;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI;
    addParticle({
      x: x + 0.5 + (Math.random() - 0.5) * 0.7,
      y: y + 0.5 + (Math.random() - 0.5) * 0.7,
      z: z + 0.5 + (Math.random() - 0.5) * 0.7,
      vx: Math.sin(phi) * Math.cos(theta) * speed,
      vy: Math.cos(phi) * speed * 0.8 + player.gravitySign * 0.6,
      vz: Math.sin(phi) * Math.sin(theta) * speed,
      gravity: player.gravitySign * 7,
      drag: 1.4,
      life: 0.55 + Math.random() * 0.7,
      size: 0.1 + Math.random() * 0.11,
      r: Math.min(1, r + (Math.random() - 0.5) * 0.15),
      g: Math.min(1, g + (Math.random() - 0.5) * 0.15),
      b: Math.min(1, b + (Math.random() - 0.5) * 0.15),
      alpha0: 0.9,
      glow,
    });
  }
}

function spawnPlaceBurst(x, y, z, id) {
  const [r, g, b] = blockColor(id);
  for (let i = 0; i < 7; i++) {
    addParticle({
      x: x + 0.5 + (Math.random() - 0.5) * 0.9,
      y: y + 0.5 + (Math.random() - 0.5) * 0.9,
      z: z + 0.5 + (Math.random() - 0.5) * 0.9,
      vx: (Math.random() - 0.5) * 1.6,
      vy: (Math.random() - 0.5) * 1.6 + player.gravitySign * 0.3,
      vz: (Math.random() - 0.5) * 1.6,
      gravity: player.gravitySign * 3,
      drag: 2.4,
      life: 0.35 + Math.random() * 0.35,
      size: 0.06 + Math.random() * 0.06,
      r,
      g,
      b,
      alpha0: 0.7,
      glow: BLOCKS[id] ? BLOCKS[id].glow : 0,
    });
  }
}

function spawnShardBurst(x, y, z) {
  for (let i = 0; i < 46; i++) {
    const speed = 1.5 + Math.random() * 4.5;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI;
    addParticle({
      x: x + 0.5,
      y: y + 0.5,
      z: z + 0.5,
      vx: Math.sin(phi) * Math.cos(theta) * speed,
      vy: Math.cos(phi) * speed,
      vz: Math.sin(phi) * Math.sin(theta) * speed,
      gravity: player.gravitySign * 2.2,
      drag: 0.7,
      life: 1.1 + Math.random() * 1.1,
      size: 0.08 + Math.random() * 0.12,
      r: 0.4 + Math.random() * 0.5,
      g: 0.95,
      b: 1,
      alpha0: 1,
      glow: 1,
    });
  }
}

function spawnFootDust() {
  const below = blockUnderPlayer();
  const color = below ? blockColor(below) : [0.6, 0.7, 0.65];
  for (let i = 0; i < 2; i++) {
    addParticle({
      x: player.pos.x + (Math.random() - 0.5) * 0.4,
      y: player.pos.y + player.gravitySign * (PHYS.halfHeight - 0.05),
      z: player.pos.z + (Math.random() - 0.5) * 0.4,
      vx: (Math.random() - 0.5) * 0.5,
      vy: player.gravitySign * 0.15,
      vz: (Math.random() - 0.5) * 0.5,
      gravity: player.gravitySign * 1.4,
      drag: 2.5,
      life: 0.4 + Math.random() * 0.4,
      size: 0.05 + Math.random() * 0.04,
      r: color[0],
      g: color[1],
      b: color[2],
      alpha0: 0.35,
      glow: 0,
    });
  }
}

function updateAmbience(dt) {
  ambientTimer -= dt;
  if (ambientTimer > 0) return;
  ambientTimer = 0.32 + Math.random() * 0.5;

  if (particles.length > 820) return;

  // Drifting motes in the open sky beneath the island.
  if (Math.random() < 0.85) {
    const angle = Math.random() * Math.PI * 2;
    const radius = 3 + Math.random() * 14;
    const x = player.pos.x + Math.cos(angle) * radius;
    const z = player.pos.z + Math.sin(angle) * radius;
    const y = player.pos.y + (Math.random() - 0.5) * 12;
    if (!world.isSolid(Math.floor(x), Math.floor(y), Math.floor(z))) {
      addParticle({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 0.25,
        vy: player.gravitySign * (0.1 + Math.random() * 0.25),
        vz: (Math.random() - 0.5) * 0.25,
        gravity: 0,
        drag: 0.1,
        life: 3 + Math.random() * 4,
        size: 0.05 + Math.random() * 0.05,
        r: 0.6,
        g: 0.9,
        b: 0.86,
        alpha0: 0.22,
        glow: 0,
      });
    }
  }

  // Falling grit when the island is unstable.
  if (world.stability < STABILITY.critical && Math.random() < 0.8) {
    const angle = Math.random() * Math.PI * 2;
    const radius = 2 + Math.random() * 8;
    const x = player.pos.x + Math.cos(angle) * radius;
    const z = player.pos.z + Math.sin(angle) * radius;
    const y = player.pos.y + player.gravitySign * (1 + Math.random() * 6);
    if (!world.isSolid(Math.floor(x), Math.floor(y), Math.floor(z))) {
      addParticle({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 0.6,
        vy: player.gravitySign * (0.6 + Math.random()),
        vz: (Math.random() - 0.5) * 0.6,
        gravity: player.gravitySign * 5,
        drag: 0.2,
        life: 0.8 + Math.random() * 1.2,
        size: 0.07 + Math.random() * 0.09,
        r: 0.55,
        g: 0.53,
        b: 0.48,
        alpha0: 0.6,
        glow: 0,
      });
    }
  }
}

function blockUnderPlayer() {
  const bx = Math.floor(player.pos.x);
  const bz = Math.floor(player.pos.z);
  const by = Math.floor(player.pos.y + player.gravitySign * (PHYS.halfHeight + 0.08));
  const id = world.getBlock(bx, by, bz);
  return id || 0;
}

function footstepBelow() {
  const id = blockUnderPlayer();
  const def = BLOCKS[id];
  return def ? def.footstep : 'stone';
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

function saveNow() {
  if (!world || !player) return false;
  const ok = saveGame({
    world: world.serialize(),
    player: player.serialize(),
    selected,
    elapsed,
  });
  if (ok) ui.setSaveNote('Progress saved.');
  return ok;
}

// ---------------------------------------------------------------------------
// Global listeners
// ---------------------------------------------------------------------------

window.addEventListener('beforeunload', () => {
  if (world && player && state !== 'title') saveNow();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'playing') {
    pauseGame();
  }
});

boot();
