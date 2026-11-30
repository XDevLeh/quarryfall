/**
 * Quarryfall — pointer lock, keyboard, mouse and wheel input.
 *
 * Edge-triggered state (`wasPressed`, `mouseWasPressed`) lives for exactly
 * one frame; call `endFrame()` at the end of each tick.
 */

export class Input {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.buttons = new Set();
    this.buttonsPressed = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelDelta = 0;
    this.locked = false;
    this.enabled = false;
    this.onLockChange = options.onLockChange || (() => {});
    this.onEscape = options.onEscape || (() => {});

    this._onKeyDown = (e) => {
      if (!this.enabled) return;
      if (
        e.code === 'Tab' ||
        e.code === 'Space' ||
        e.code.startsWith('Arrow') ||
        e.code === 'ShiftLeft'
      ) {
        e.preventDefault();
      }
      if (e.code === 'Escape' && !this.locked) {
        this.onEscape();
        return;
      }
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    };

    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };

    this._onMouseMove = (e) => {
      if (!this.locked || !this.enabled) return;
      this.mouseDX += e.movementX || 0;
      this.mouseDY += e.movementY || 0;
    };

    this._onMouseDown = (e) => {
      if (!this.enabled) return;
      if (this.locked) e.preventDefault();
      this.buttons.add(e.button);
      this.buttonsPressed.add(e.button);
    };

    this._onMouseUp = (e) => {
      this.buttons.delete(e.button);
    };

    this._onWheel = (e) => {
      if (!this.locked || !this.enabled) return;
      e.preventDefault();
      this.wheelDelta += Math.sign(e.deltaY);
    };

    this._onContextMenu = (e) => {
      if (this.enabled) e.preventDefault();
    };

    this._onLockChange = () => {
      this.locked = document.pointerLockElement === this.canvas;
      this.releaseAll();
      this.onLockChange(this.locked);
    };

    this._onBlur = () => this.releaseAll();

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('wheel', this._onWheel, { passive: false });
    window.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('pointerlockchange', this._onLockChange);
  }

  requestPointerLock() {
    if (this.locked) return;
    const result = this.canvas.requestPointerLock();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {});
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  isDown(code) {
    return this.enabled && this.keys.has(code);
  }

  wasPressed(code) {
    return this.enabled && this.pressed.has(code);
  }

  mouseHeld(button = 0) {
    return this.enabled && this.buttons.has(button);
  }

  mouseWasPressed(button = 0) {
    return this.enabled && this.buttonsPressed.has(button);
  }

  consumeMouse() {
    const dx = this.mouseDX;
    const dy = this.mouseDY;
    this.mouseDX = 0;
    this.mouseDY = 0;
    return { dx, dy };
  }

  consumeWheel() {
    const d = this.wheelDelta;
    this.wheelDelta = 0;
    return d;
  }

  releaseAll() {
    this.keys.clear();
    this.pressed.clear();
    this.buttons.clear();
    this.buttonsPressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelDelta = 0;
  }

  endFrame() {
    this.pressed.clear();
    this.buttonsPressed.clear();
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('pointerlockchange', this._onLockChange);
  }
}
