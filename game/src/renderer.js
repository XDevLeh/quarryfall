/**
 * Quarryfall — WebGL2 renderer.
 *
 * Passes: sky gradient -> chunk geometry (baked light + AO) -> block
 * highlight -> soft particles. Chunk meshes own their world-space
 * vertices, so a frame is just one draw call per visible chunk.
 */

import { ATLAS_GRID, SKY } from './config.js';
import {
  extractFrustum,
  mat4,
  mat4multiply,
  mat4perspective,
  mat4lookAt,
  sphereInFrustum,
} from './math.js';
import { createAtlasCanvas } from './textures.js';

const CHUNK_STRIDE = 7;
const PARTICLE_STRIDE = 8;
const PARTICLE_CAPACITY = 3600;

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const CHUNK_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUV;
layout(location = 2) in float aShade;
layout(location = 3) in float aEmis;

uniform mat4 uViewProj;

out vec2 vUV;
out float vShade;
out float vEmis;
out vec3 vWorld;

void main() {
  vWorld = aPos;
  vUV = aUV;
  vShade = aShade;
  vEmis = aEmis;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const CHUNK_FS = `#version 300 es
precision highp float;

uniform sampler2D uAtlas;
uniform vec3 uCam;
uniform vec3 uFogColor;
uniform vec2 uFogRange;
uniform vec3 uTint;

in vec2 vUV;
in float vShade;
in float vEmis;
in vec3 vWorld;

out vec4 outColor;

void main() {
  vec4 tex = texture(uAtlas, vUV);
  // Ambient lift keeps shadowed faces readable while baked face light
  // still carries the direction of the sky below the island.
  const float ambient = 0.34;
  vec3 lit = tex.rgb * (vShade + ambient) * uTint;
  lit += tex.rgb * vEmis * 0.85;

  float dist = distance(vWorld, uCam);
  float fog = smoothstep(uFogRange.x, uFogRange.y, dist);
  vec3 col = mix(lit, uFogColor, fog);

  outColor = vec4(col, 1.0);
}`;

const SKY_VS = `#version 300 es
out vec2 vNDC;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vNDC = p * 2.0 - 1.0;
  gl_Position = vec4(vNDC, 0.999, 1.0);
}`;

const SKY_FS = `#version 300 es
precision highp float;

in vec2 vNDC;

uniform vec3 uFwd;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uTanHalf;
uniform float uAspect;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uAbyss;
uniform vec3 uAbyssDeep;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uTime;

out vec4 outColor;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453);
}

void main() {
  vec3 dir = normalize(uFwd + uRight * (vNDC.x * uTanHalf * uAspect) + uUp * (vNDC.y * uTanHalf));
  float y = dir.y;
  vec3 col;

  if (y >= 0.0) {
    col = mix(uHorizon, uZenith, pow(clamp(y, 0.0, 1.0), 0.62));
    vec3 sp = floor(dir * 220.0);
    float star = step(0.9986, hash21(sp.xy + sp.z * 13.7));
    col += vec3(0.85, 0.9, 1.0) * star * smoothstep(0.08, 0.45, y);
  } else {
    float down = clamp(-y, 0.0, 1.0);
    col = mix(uHorizon, uAbyss, smoothstep(0.0, 0.32, down));
    col = mix(col, uAbyssDeep, smoothstep(0.3, 1.0, down));
    col += uAbyss * 0.22 * exp(-down * 9.0);
  }

  float sd = max(dot(dir, normalize(uSunDir)), 0.0);
  col += uSunColor * pow(sd, 220.0) * 1.2;
  col += uSunColor * pow(sd, 10.0) * 0.12;

  float band = sin(y * 26.0 + dir.x * 2.4 + uTime * 0.05) * 0.5 + 0.5;
  col += uAbyss * 0.03 * band * smoothstep(0.0, 0.35, -y);

  outColor = vec4(col, 1.0);
}`;

const PARTICLE_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
layout(location = 2) in float aSize;

uniform mat4 uViewProj;
uniform vec3 uCam;
uniform float uPixelScale;

out vec4 vColor;

void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  float dist = max(distance(aPos, uCam), 0.4);
  gl_PointSize = clamp(aSize * uPixelScale / dist, 1.0, 56.0);
  vColor = aColor;
}`;

const PARTICLE_FS = `#version 300 es
precision highp float;

in vec4 vColor;
out vec4 outColor;

void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d);
  if (r2 > 0.25) discard;
  float a = smoothstep(0.25, 0.02, r2) * vColor.a;
  outColor = vec4(vColor.rgb, a);
}`;

const LINE_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uOffset;
void main() {
  gl_Position = uViewProj * vec4(aPos + uOffset, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
  outColor = uColor;
}`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compile(gl, type, source, label) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed (${label}): ${log}`);
  }
  return shader;
}

function program(gl, vsSource, fsSource, label) {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSource, `${label}.vs`);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSource, `${label}.fs`);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link failed (${label}): ${log}`);
  }
  return prog;
}

function uniformMap(gl, prog, names) {
  const map = {};
  for (const name of names) map[name] = gl.getUniformLocation(prog, name);
  return map;
}

const HIGHLIGHT_EDGES = (() => {
  const e = 0.003;
  const lo = -e;
  const hi = 1 + e;
  const c = [
    [lo, lo, lo],
    [hi, lo, lo],
    [hi, lo, hi],
    [lo, lo, hi],
    [lo, hi, lo],
    [hi, hi, lo],
    [hi, hi, hi],
    [lo, hi, hi],
  ];
  const pairs = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const out = new Float32Array(pairs.length * 6);
  let i = 0;
  for (const [a, b] of pairs) {
    out[i++] = c[a][0]; out[i++] = c[a][1]; out[i++] = c[a][2];
    out[i++] = c[b][0]; out[i++] = c[b][1]; out[i++] = c[b][2];
  }
  return out;
})();

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      // Keep the colour buffer readable after compositing so external
      // screenshots and canvas snapshots do not come out black.
      preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;

    this.proj = mat4();
    this.view = mat4();
    this.viewProj = mat4();
    this.planes = new Float32Array(24);

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.aspect = 1;
    this.stats = { drawn: 0, triangles: 0 };

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);

    this.chunkProgram = program(gl, CHUNK_VS, CHUNK_FS, 'chunk');
    this.chunkUniforms = uniformMap(gl, this.chunkProgram, [
      'uViewProj',
      'uAtlas',
      'uCam',
      'uFogColor',
      'uFogRange',
      'uTint',
    ]);

    this.skyProgram = program(gl, SKY_VS, SKY_FS, 'sky');
    this.skyUniforms = uniformMap(gl, this.skyProgram, [
      'uFwd',
      'uRight',
      'uUp',
      'uTanHalf',
      'uAspect',
      'uZenith',
      'uHorizon',
      'uAbyss',
      'uAbyssDeep',
      'uSunColor',
      'uSunDir',
      'uTime',
    ]);

    this.particleProgram = program(gl, PARTICLE_VS, PARTICLE_FS, 'particle');
    this.particleUniforms = uniformMap(gl, this.particleProgram, [
      'uViewProj',
      'uCam',
      'uPixelScale',
    ]);

    this.lineProgram = program(gl, LINE_VS, LINE_FS, 'line');
    this.lineUniforms = uniformMap(gl, this.lineProgram, ['uViewProj', 'uOffset', 'uColor']);

    this.atlas = this.createAtlasTexture();
    this.chunks = new Map();
    this.skyVao = gl.createVertexArray();
    this.particleData = new Float32Array(PARTICLE_CAPACITY * PARTICLE_STRIDE);
    this.particleVao = this.createParticleBuffers();
    this.highlightVao = this.createHighlightBuffer();

    this.resize();
  }

  createAtlasTexture() {
    const gl = this.gl;
    const canvas = createAtlasCanvas();
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.log2(ATLAS_GRID * 4));
    return tex;
  }

  createParticleBuffers() {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.particleData.byteLength, gl.DYNAMIC_DRAW);
    const stride = PARTICLE_STRIDE * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 28);
    gl.bindVertexArray(null);
    this.particleVbo = vbo;
    return vao;
  }

  createHighlightBuffer() {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, HIGHLIGHT_EDGES, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return vao;
  }

  // -------------------------------------------------------------------------
  // Chunk mesh lifetime
  // -------------------------------------------------------------------------

  uploadChunk(key, mesh) {
    if (!mesh) {
      this.removeChunk(key);
      return;
    }
    const gl = this.gl;
    let entry = this.chunks.get(key);
    if (!entry) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      const stride = CHUNK_STRIDE * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 20);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 24);
      gl.bindVertexArray(null);
      entry = { vao, vbo, count: 0, center: mesh.center, radius: mesh.radius };
      this.chunks.set(key, entry);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, entry.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    entry.count = mesh.vertexCount;
    entry.center = mesh.center;
    entry.radius = mesh.radius;
  }

  removeChunk(key) {
    const entry = this.chunks.get(key);
    if (!entry) return;
    const gl = this.gl;
    gl.deleteBuffer(entry.vbo);
    gl.deleteVertexArray(entry.vao);
    this.chunks.delete(key);
  }

  clearChunks() {
    for (const key of [...this.chunks.keys()]) this.removeChunk(key);
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  resize() {
    const gl = this.gl;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = this.canvas.clientWidth || window.innerWidth;
    const cssH = this.canvas.clientHeight || window.innerHeight;
    const w = Math.max(1, Math.floor(cssW * dpr));
    const h = Math.max(1, Math.floor(cssH * dpr));
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.dpr = dpr;
    this.aspect = w / h;
    gl.viewport(0, 0, w, h);
    return this.aspect;
  }

  render(scene) {
    const gl = this.gl;
    const { camera, particles, highlight, time } = scene;
    this.resize();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(SKY.fog[0], SKY.fog[1], SKY.fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    mat4perspective(this.proj, camera.fov, this.aspect, 0.05, 420);
    mat4lookAt(
      this.view,
      camera.eye,
      { x: camera.eye.x + camera.fwd.x, y: camera.eye.y + camera.fwd.y, z: camera.eye.z + camera.fwd.z },
      camera.up,
    );
    mat4multiply(this.viewProj, this.proj, this.view);
    extractFrustum(this.viewProj, this.planes);

    // --- sky ---------------------------------------------------------------
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.skyProgram);
    const su = this.skyUniforms;
    gl.uniform3f(su.uFwd, camera.fwd.x, camera.fwd.y, camera.fwd.z);
    gl.uniform3f(su.uRight, camera.right.x, camera.right.y, camera.right.z);
    gl.uniform3f(su.uUp, camera.up.x, camera.up.y, camera.up.z);
    gl.uniform1f(su.uTanHalf, camera.tanHalf);
    gl.uniform1f(su.uAspect, this.aspect);
    gl.uniform3fv(su.uZenith, SKY.zenith);
    gl.uniform3fv(su.uHorizon, SKY.horizon);
    gl.uniform3fv(su.uAbyss, SKY.abyss);
    gl.uniform3fv(su.uAbyssDeep, SKY.abyssDeep);
    gl.uniform3fv(su.uSunColor, SKY.sun);
    gl.uniform3fv(su.uSunDir, SKY.sunDir);
    gl.uniform1f(su.uTime, time);
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    // --- opaque chunks -----------------------------------------------------
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.chunkProgram);
    const cu = this.chunkUniforms;
    gl.uniformMatrix4fv(cu.uViewProj, false, this.viewProj);
    gl.uniform3f(cu.uCam, camera.eye.x, camera.eye.y, camera.eye.z);
    gl.uniform3fv(cu.uFogColor, SKY.fog);
    gl.uniform2f(cu.uFogRange, 30, 116);
    gl.uniform3f(cu.uTint, 1.0, 1.0, 1.0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.uniform1i(cu.uAtlas, 0);

    let drawn = 0;
    let triangles = 0;
    for (const entry of this.chunks.values()) {
      if (!entry.count) continue;
      const c = entry.center;
      if (!sphereInFrustum(this.planes, c.x, c.y, c.z, entry.radius)) continue;
      gl.bindVertexArray(entry.vao);
      gl.drawArrays(gl.TRIANGLES, 0, entry.count);
      drawn++;
      triangles += entry.count / 3;
    }
    gl.bindVertexArray(null);
    this.stats.drawn = drawn;
    this.stats.triangles = Math.round(triangles);

    // --- targeted block outline -------------------------------------------
    if (highlight) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(this.lineProgram);
      gl.uniformMatrix4fv(this.lineUniforms.uViewProj, false, this.viewProj);
      gl.uniform3f(this.lineUniforms.uOffset, highlight.x, highlight.y, highlight.z);
      gl.uniform4f(this.lineUniforms.uColor, 0.92, 1.0, 0.8, 0.85);
      gl.bindVertexArray(this.highlightVao);
      gl.drawArrays(gl.LINES, 0, HIGHLIGHT_EDGES.length / 3);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }

    // --- particles ---------------------------------------------------------
    const count = this.uploadParticles(particles || []);
    if (count > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(this.particleProgram);
      gl.uniformMatrix4fv(this.particleUniforms.uViewProj, false, this.viewProj);
      gl.uniform3f(
        this.particleUniforms.uCam,
        camera.eye.x,
        camera.eye.y,
        camera.eye.z,
      );
      gl.uniform1f(
        this.particleUniforms.uPixelScale,
        (this.height * 0.5) / Math.max(0.01, camera.tanHalf),
      );
      gl.bindVertexArray(this.particleVao);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }

    gl.depthMask(true);
  }

  uploadParticles(particles) {
    const gl = this.gl;
    const data = this.particleData;
    let n = 0;
    const max = Math.min(particles.length, PARTICLE_CAPACITY);
    for (let i = 0; i < max; i++) {
      const p = particles[i];
      const o = n * PARTICLE_STRIDE;
      data[o] = p.x;
      data[o + 1] = p.y;
      data[o + 2] = p.z;
      data[o + 3] = p.r;
      data[o + 4] = p.g;
      data[o + 5] = p.b;
      data[o + 6] = p.a;
      data[o + 7] = p.size;
      n++;
    }
    if (n === 0) return 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * PARTICLE_STRIDE);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return n;
  }
}
