/**
 * Quarryfall — first-person controller.
 *
 * Gravity points up by default (the island's underside is the floor), so
 * "up" for the camera is -Y and the player hangs head-down beneath the
 * rock. A Skyglass shard flips gravity for a few seconds; the camera basis
 * rolls to the new up-vector so the world turns over smoothly.
 */

import { PHYS, GRAVITY_DOWN, GRAVITY_UP, FLIP_DURATION } from './config.js';
import { clamp, vcross, vdot, vnorm, vrotate, v3 } from './math.js';

const EPS = 1e-4;

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = { x: world.spawn.x, y: world.spawn.y, z: world.spawn.z };
    this.vel = { x: 0, y: 0, z: 0 };

    this.fwd = { x: 0, y: 0, z: -1 };
    this.right = { x: 1, y: 0, z: 0 };
    this.up = { x: 0, y: -1, z: 0 };

    this.pitch = 0;
    this.gravitySign = GRAVITY_UP; // inverted gravity
    this.flipTimer = 0;
    this.onGround = false;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.bob = 0;
    this.speed = 0;
    this.shake = 0;
    this.shakeSeed = 0;

    this.hitPosY = false;
    this.hitNegY = false;
    this.target = null;
    this.eye = v3(this.pos.x, this.pos.y, this.pos.z);
    this.fov = (72 * Math.PI) / 180;
    this.tanHalf = Math.tan(this.fov / 2);
    this.fallPeak = 0;

    this._tmpUp = v3();
    this._tmpAxis = v3();
    this._tmpFlat = v3();
  }

  get inverted() {
    return this.gravitySign === GRAVITY_UP;
  }

  /** Break a shard: flip gravity (or refresh the timer if already flipped). */
  flipGravity() {
    this.gravitySign = GRAVITY_UP === this.gravitySign ? GRAVITY_DOWN : GRAVITY_UP;
    this.flipTimer = FLIP_DURATION;
  }

  look(dx, dy) {
    const sens = PHYS.mouseSensitivity;
    const yaw = -dx * sens;
    vrotate(this.fwd, this.fwd, this.up, yaw);
    vrotate(this.right, this.right, this.up, yaw);

    const oldPitch = this.pitch;
    this.pitch = clamp(this.pitch - dy * sens, -PHYS.maxPitch, PHYS.maxPitch);
    const applied = this.pitch - oldPitch;
    if (applied !== 0) {
      vrotate(this.fwd, this.fwd, this.right, applied);
      vrotate(this.up, this.up, this.right, applied);
    }
    vnorm(this.fwd, this.fwd);
    vnorm(this.right, this.right);
    vnorm(this.up, this.up);
  }

  /** Smoothly roll the camera basis toward the gravity up-vector. */
  alignCameraToGravity(dt) {
    const targetSign = -this.gravitySign;
    this._tmpUp.x = 0;
    this._tmpUp.y = targetSign;
    this._tmpUp.z = 0;

    const d = clamp(vdot(this.up, this._tmpUp), -1, 1);
    if (d > 0.99999) return;

    const angle = Math.acos(d);
    vcross(this._tmpAxis, this.up, this._tmpUp);
    const len = Math.hypot(this._tmpAxis.x, this._tmpAxis.y, this._tmpAxis.z);
    if (len < 1e-5) {
      // Exactly opposite: pick any perpendicular axis.
      this._tmpAxis.x = 1;
      this._tmpAxis.y = 0;
      this._tmpAxis.z = 0;
    } else {
      this._tmpAxis.x /= len;
      this._tmpAxis.y /= len;
      this._tmpAxis.z /= len;
    }

    const step = Math.min(angle, dt * PHYS.rollSpeed);
    vrotate(this.fwd, this.fwd, this._tmpAxis, step);
    vrotate(this.right, this.right, this._tmpAxis, step);
    vrotate(this.up, this.up, this._tmpAxis, step);
    vnorm(this.fwd, this.fwd);
    vnorm(this.right, this.right);
    vnorm(this.up, this.up);
  }

  update(dt, input) {
    // Gravity timer.
    if (this.flipTimer > 0) {
      this.flipTimer = Math.max(0, this.flipTimer - dt);
      if (this.flipTimer === 0) this.gravitySign = GRAVITY_UP;
    }

    this.alignCameraToGravity(dt);

    // --- input axes --------------------------------------------------------
    let forward = 0;
    let strafe = 0;
    if (input.isDown('KeyW') || input.isDown('ArrowUp')) forward += 1;
    if (input.isDown('KeyS') || input.isDown('ArrowDown')) forward -= 1;
    if (input.isDown('KeyD') || input.isDown('ArrowRight')) strafe += 1;
    if (input.isDown('KeyA') || input.isDown('ArrowLeft')) strafe -= 1;
    const sprint = input.isDown('ShiftLeft') || input.isDown('ShiftRight');

    if (input.wasPressed('Space')) this.jumpBuffer = PHYS.jumpBuffer;
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    // --- movement basis ----------------------------------------------------
    // Reject the component along the gravity axis so movement stays on the
    // surface plane, whichever way "up" currently points.
    this._tmpFlat.x = this.fwd.x - this.up.x * vdot(this.fwd, this.up);
    this._tmpFlat.y = this.fwd.y - this.up.y * vdot(this.fwd, this.up);
    this._tmpFlat.z = this.fwd.z - this.up.z * vdot(this.fwd, this.up);
    vnorm(this._tmpFlat, this._tmpFlat);

    const rightDotUp = vdot(this.right, this.up);
    const rightFlat = v3(
      this.right.x - this.up.x * rightDotUp,
      this.right.y - this.up.y * rightDotUp,
      this.right.z - this.up.z * rightDotUp,
    );
    vnorm(rightFlat, rightFlat);

    let wishX = this._tmpFlat.x * forward + rightFlat.x * strafe;
    let wishZ = this._tmpFlat.z * forward + rightFlat.z * strafe;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const speed = sprint ? PHYS.sprintSpeed : PHYS.walkSpeed;
    const accel = this.onGround ? PHYS.groundAccel : PHYS.airAccel;
    const blend = Math.min(1, accel * dt);
    this.vel.x += (wishX * speed - this.vel.x) * blend;
    this.vel.z += (wishZ * speed - this.vel.z) * blend;
    if (this.onGround && wishLen === 0) {
      const damp = Math.max(0, 1 - PHYS.friction * dt);
      this.vel.x *= damp;
      this.vel.z *= damp;
    }

    // --- jump & gravity ----------------------------------------------------
    if (this.onGround) this.coyote = 0.1;
    else this.coyote = Math.max(0, this.coyote - dt);

    if (this.jumpBuffer > 0 && (this.onGround || this.coyote > 0)) {
      this.vel.y = -this.gravitySign * PHYS.jumpSpeed;
      this.jumpBuffer = 0;
      this.coyote = 0;
      this.onGround = false;
    }

    this.vel.y += this.gravitySign * PHYS.gravity * dt;
    this.vel.y = clamp(this.vel.y, -PHYS.maxFallSpeed, PHYS.maxFallSpeed);

    // --- integrate & collide ----------------------------------------------
    this.hitPosY = false;
    this.hitNegY = false;
    this.moveAxis('y', this.vel.y * dt);
    this.moveAxis('x', this.vel.x * dt);
    this.moveAxis('z', this.vel.z * dt);

    this.onGround = this.gravitySign > 0 ? this.hitPosY : this.hitNegY;

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && this.speed > 0.6) this.bob += dt * this.speed * 2.1;

    // Safety net: never let the player escape into infinity.
    if (this.pos.y < -24 || this.pos.y > 96 || Math.abs(this.pos.x) > 92 || Math.abs(this.pos.z) > 92) {
      this.respawn();
    }

    // --- eye, target -------------------------------------------------------
    const bobAmount = this.onGround ? Math.sin(this.bob) * 0.035 : 0;
    this.eye.x = this.pos.x + this.up.x * (PHYS.eyeOffset + bobAmount);
    this.eye.y = this.pos.y + this.up.y * (PHYS.eyeOffset + bobAmount);
    this.eye.z = this.pos.z + this.up.z * (PHYS.eyeOffset + bobAmount);

    this.target = this.raycast(PHYS.reach);
  }

  respawn() {
    this.pos.x = this.world.spawn.x;
    this.pos.y = this.world.spawn.y;
    this.pos.z = this.world.spawn.z;
    this.vel.x = this.vel.y = this.vel.z = 0;
    this.gravitySign = GRAVITY_UP;
    this.flipTimer = 0;
    this.up.x = 0;
    this.up.y = -1;
    this.up.z = 0;
    this.fwd.x = 0;
    this.fwd.y = 0;
    this.fwd.z = -1;
    this.right.x = 1;
    this.right.y = 0;
    this.right.z = 0;
    this.pitch = 0;
  }

  moveAxis(axis, amount) {
    if (amount === 0) return;
    let remaining = amount;
    const sign = Math.sign(remaining);
    // Substep so fast movement can't tunnel through a block.
    while (Math.abs(remaining) > EPS) {
      const step = sign * Math.min(Math.abs(remaining), 0.2);
      const before = this.pos[axis];
      this.pos[axis] = before + step;
      if (this.collides(this.pos.x, this.pos.y, this.pos.z)) {
        this.pos[axis] = before;
        this.vel[axis] = 0;
        if (axis === 'y') {
          if (step > 0) this.hitPosY = true;
          else this.hitNegY = true;
        }
        return;
      }
      remaining -= step;
    }
  }

  collides(x, y, z) {
    const hw = PHYS.halfWidth;
    const hh = PHYS.halfHeight;
    const minX = Math.floor(x - hw);
    const maxX = Math.floor(x + hw);
    const minY = Math.floor(y - hh);
    const maxY = Math.floor(y + hh);
    const minZ = Math.floor(z - hw);
    const maxZ = Math.floor(z + hw);
    for (let by = minY; by <= maxY; by++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        for (let bx = minX; bx <= maxX; bx++) {
          if (this.world.isSolid(bx, by, bz)) return true;
        }
      }
    }
    return false;
  }

  /** Voxel DDA along the view ray. Returns the block and the entered face. */
  raycast(maxDistance = PHYS.reach) {
    const o = this.eye;
    const d = this.fwd;
    let x = Math.floor(o.x);
    let y = Math.floor(o.y);
    let z = Math.floor(o.z);

    const stepX = d.x > 0 ? 1 : d.x < 0 ? -1 : 0;
    const stepY = d.y > 0 ? 1 : d.y < 0 ? -1 : 0;
    const stepZ = d.z > 0 ? 1 : d.z < 0 ? -1 : 0;

    const dx = stepX === 0 ? Infinity : Math.abs(1 / d.x);
    const dy = stepY === 0 ? Infinity : Math.abs(1 / d.y);
    const dz = stepZ === 0 ? Infinity : Math.abs(1 / d.z);

    let tx = stepX === 0 ? Infinity : (stepX > 0 ? x + 1 - o.x : o.x - x) / Math.abs(d.x);
    let ty = stepY === 0 ? Infinity : (stepY > 0 ? y + 1 - o.y : o.y - y) / Math.abs(d.y);
    let tz = stepZ === 0 ? Infinity : (stepZ > 0 ? z + 1 - o.z : o.z - z) / Math.abs(d.z);

    let nx = 0;
    let ny = 0;
    let nz = 0;
    let t = 0;

    for (let i = 0; i < 256; i++) {
      const id = this.world.getBlock(x, y, z);
      if (id !== 0) {
        return { x, y, z, id, nx, ny, nz, distance: t };
      }
      if (tx < ty && tx < tz) {
        x += stepX;
        t = tx;
        tx += dx;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else if (ty < tz) {
        y += stepY;
        t = ty;
        ty += dy;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        z += stepZ;
        t = tz;
        tz += dz;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
      if (t > maxDistance) break;
    }
    return null;
  }

  /** Would a block at (bx,by,bz) overlap the player? */
  blockIntersectsPlayer(bx, by, bz) {
    const hw = PHYS.halfWidth;
    const hh = PHYS.halfHeight;
    return (
      bx + 1 > this.pos.x - hw &&
      bx < this.pos.x + hw &&
      by + 1 > this.pos.y - hh &&
      by < this.pos.y + hh &&
      bz + 1 > this.pos.z - hw &&
      bz < this.pos.z + hw
    );
  }

  getCamera(time) {
    const shake = this.shake;
    let sx = 0;
    let sy = 0;
    if (shake > 0.0001) {
      sx = Math.sin(time * 37.1 + 1.7) * shake;
      sy = Math.cos(time * 43.7 + 0.3) * shake;
    }
    return {
      eye: {
        x: this.eye.x + this.right.x * sx + this.up.x * sy,
        y: this.eye.y + this.right.y * sx + this.up.y * sy,
        z: this.eye.z + this.right.z * sx + this.up.z * sy,
      },
      fwd: this.fwd,
      right: this.right,
      up: this.up,
      fov: this.fov,
      tanHalf: this.tanHalf,
    };
  }

  serialize() {
    return {
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      fwd: { ...this.fwd },
      up: { ...this.up },
      pitch: this.pitch,
      gravitySign: this.gravitySign,
      flipTimer: this.flipTimer,
    };
  }

  restore(state) {
    if (!state) return;
    if (Number.isFinite(state.x)) this.pos.x = state.x;
    if (Number.isFinite(state.y)) this.pos.y = state.y;
    if (Number.isFinite(state.z)) this.pos.z = state.z;
    if (state.fwd && Number.isFinite(state.fwd.x)) {
      vnorm(this.fwd, state.fwd);
      if (state.up && Number.isFinite(state.up.y)) {
        vnorm(this.up, state.up);
        vcross(this.right, this.fwd, this.up);
        if (Math.hypot(this.right.x, this.right.y, this.right.z) < 1e-4) {
          this.right.x = 1;
          this.right.y = 0;
          this.right.z = 0;
        }
        vnorm(this.right, this.right);
        // Re-orthogonalize up against forward/right to undo save drift.
        vcross(this.up, this.right, this.fwd);
        vnorm(this.up, this.up);
      }
    }
    if (Number.isFinite(state.pitch)) this.pitch = clamp(state.pitch, -PHYS.maxPitch, PHYS.maxPitch);
    if (state.gravitySign === 1 || state.gravitySign === -1) this.gravitySign = state.gravitySign;
    if (Number.isFinite(state.flipTimer)) this.flipTimer = Math.max(0, state.flipTimer);
    this.vel.x = this.vel.y = this.vel.z = 0;
    this.eye.x = this.pos.x + this.up.x * PHYS.eyeOffset;
    this.eye.y = this.pos.y + this.up.y * PHYS.eyeOffset;
    this.eye.z = this.pos.z + this.up.z * PHYS.eyeOffset;
  }
}
