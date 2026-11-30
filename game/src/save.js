/**
 * Quarryfall — localStorage persistence.
 *
 * One slot. Saves are versioned; a mismatch is discarded rather than
 * half-loaded.
 */

import { SAVE_KEY, SAVE_VERSION } from './config.js';

export function hasSave() {
  try {
    return localStorage.getItem(SAVE_KEY) !== null;
  } catch (err) {
    return false;
  }
}

export function saveGame(payload) {
  try {
    const body = {
      version: SAVE_VERSION,
      when: Date.now(),
      ...payload,
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(body));
    return true;
  } catch (err) {
    return false;
  }
}

export function loadGame() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== SAVE_VERSION) return null;
    return parsed;
  } catch (err) {
    return null;
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch (err) {
    /* storage may be disabled; nothing sensible to do */
  }
}

export function saveAgeLabel(save) {
  if (!save || !save.when) return '';
  const mins = Math.max(1, Math.round((Date.now() - save.when) / 60000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return `${hours} h ago`;
}
