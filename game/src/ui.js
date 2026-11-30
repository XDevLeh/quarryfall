/**
 * Quarryfall — DOM overlay: screens, HUD, hotbar, toasts.
 *
 * The 3D canvas stays untouched behind this layer; every screen is plain
 * markup toggled with a single `hidden` class.
 */

import { BLOCKS, HOTBAR, STABILITY } from './config.js';

const SCREENS = {
  title: 'title-screen',
  loading: 'loading-screen',
  pause: 'pause-screen',
  error: 'error-screen',
};

export class UI {
  constructor(handlers = {}) {
    this.handlers = handlers;

    this.hud = document.getElementById('hud');
    this.loadingFill = document.getElementById('loading-fill');
    this.loadingLabel = document.getElementById('loading-label');
    this.stabilityFill = document.getElementById('stability-fill');
    this.stabilityValue = document.getElementById('stability-value');
    this.stabilityBar = document.getElementById('stability-bar');
    this.shardCount = document.getElementById('shard-count');
    this.gravityState = document.getElementById('gravity-state');
    this.shardPulseText = document.getElementById('shard-pulse-text');
    this.hotbar = document.getElementById('hotbar');
    this.selectedName = document.getElementById('selected-name');
    this.targetLabel = document.getElementById('target-label');
    this.toastStack = document.getElementById('toast-stack');
    this.fps = document.getElementById('fps');
    this.saveNote = document.getElementById('save-note');
    this.errorMessage = document.getElementById('error-message');

    this.slotEls = [];
    this.selected = 0;
    this._lastStabilityLevel = '';
    this.buildHotbar();
    this.bind();
  }

  buildHotbar() {
    this.hotbar.innerHTML = '';
    HOTBAR.forEach((id, index) => {
      const def = BLOCKS[id];
      const slot = document.createElement('div');
      slot.className = 'slot';
      slot.dataset.index = String(index);
      slot.title = `${def.name} — key ${index + 1}`;
      slot.innerHTML = `
        <span class="slot-key">${index + 1}</span>
        <span class="slot-swatch" style="--swatch:${def.swatch}"></span>
      `;
      this.hotbar.appendChild(slot);
      this.slotEls.push(slot);
    });
    this.setSelected(0);
  }

  bind() {
    const on = (id, handler) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', handler);
    };
    on('btn-start', () => this.handlers.start && this.handlers.start(false));
    on('btn-new', () => this.handlers.start && this.handlers.start(true));
    on('btn-resume', () => this.handlers.resume && this.handlers.resume());
    on('btn-pause-new', () => this.handlers.newWorld && this.handlers.newWorld());
  }

  show(name) {
    for (const [key, id] of Object.entries(SCREENS)) {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', key !== name);
    }
    const playing = name === 'game' || name === 'pause';
    this.hud.classList.toggle('hidden', !playing);
    document.body.dataset.screen = name;
    if (name !== 'game') {
      document.body.classList.remove('flipped');
      document.body.classList.remove('critical');
    }
  }

  setSaveNote(text) {
    if (this.saveNote) this.saveNote.textContent = text;
  }

  setLoading(progress, label) {
    const p = Math.max(0, Math.min(1, progress));
    if (this.loadingFill) this.loadingFill.style.width = `${(p * 100).toFixed(1)}%`;
    if (this.loadingLabel && label) this.loadingLabel.textContent = label;
  }

  showError(message) {
    if (this.errorMessage) this.errorMessage.textContent = message;
    this.show('error');
  }

  setSelected(index) {
    if (!this.slotEls.length) return;
    const next = ((index % this.slotEls.length) + this.slotEls.length) % this.slotEls.length;
    this.selected = next;
    this.slotEls.forEach((el, i) => el.classList.toggle('selected', i === next));
    const def = BLOCKS[HOTBAR[next]];
    if (this.selectedName && def) this.selectedName.textContent = def.name;
  }

  setStability(value) {
    const v = Math.max(0, Math.min(STABILITY.max, value));
    const pct = (v / STABILITY.max) * 100;
    if (this.stabilityFill) this.stabilityFill.style.width = `${pct.toFixed(1)}%`;
    if (this.stabilityValue) this.stabilityValue.textContent = `${Math.round(pct)}%`;

    const level = v <= STABILITY.critical ? 'critical' : v <= STABILITY.warn ? 'warn' : 'ok';
    if (level !== this._lastStabilityLevel) {
      this._lastStabilityLevel = level;
      if (this.stabilityBar) this.stabilityBar.dataset.level = level;
      document.body.classList.toggle('critical', level === 'critical');
    }
  }

  setShards(found, total = 8) {
    if (this.shardCount) this.shardCount.textContent = `${found} / ${total}`;
  }

  setGravity(flipped, secondsLeft = 0) {
    if (!this.gravityState) return;
    this.gravityState.textContent = flipped ? `FALLING ${secondsLeft.toFixed(1)}s` : 'INVERTED';
    this.gravityState.dataset.mode = flipped ? 'flipped' : 'up';
    document.body.classList.toggle('flipped', flipped);
  }

  setShardPulse(distance, allFound = false) {
    if (!this.shardPulseText) return;
    this.shardPulseText.textContent = allFound
      ? 'ALL SHARDS FOUND'
      : distance >= 0
        ? `SHARD ${Math.max(1, Math.round(distance))} m`
        : 'SHARD —';
  }

  setTarget(name) {
    if (!this.targetLabel) return;
    this.targetLabel.textContent = name || '';
    this.targetLabel.classList.toggle('visible', !!name);
  }

  setFps(fps) {
    if (!this.fps) return;
    this.fps.textContent = `${Math.round(fps)} fps`;
  }

  toast(text, tone = 'info') {
    if (!this.toastStack) return;
    while (this.toastStack.children.length >= 4) {
      this.toastStack.removeChild(this.toastStack.firstChild);
    }
    const el = document.createElement('div');
    el.className = `toast ${tone}`;
    el.textContent = text;
    this.toastStack.appendChild(el);
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 400);
    }, 2800);
  }
}
