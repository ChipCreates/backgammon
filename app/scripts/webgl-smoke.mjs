/**
 * WebGL smoke test — seed of the visual regression harness (.rules §13).
 *
 * Renders one textured cube OFFSCREEN (canvas never attached to the DOM)
 * with WebGL2 at a FIXED, deterministic rotation schedule — no wall clock —
 * then reads the pixel buffer and pixel-diffs against the committed baseline
 * `test/baselines/webgl-smoke.rgba`.
 *
 * Pass criteria: mean absolute per-channel diff < MEAN_DIFF_MAX and worst
 * single-pixel diff < MAX_DIFF_MAX (0..255 scale). Tolerances exist because
 * software rasterizers differ slightly across drivers/machines.
 *
 * Usage:
 *   node scripts/webgl-smoke.mjs                   # check against baseline
 *   node scripts/webgl-smoke.mjs --update-baseline # regenerate baseline
 *
 * Requires: npx playwright install chromium
 */
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WIDTH = 128;
const HEIGHT = 128;
const FRAMES = 10; // fixed rotation steps before capture
const STEP_RAD = 0.1; // radians per step — deterministic, no wall clock
const TILT_RAD = 0.35; // fixed tilt around X
const MEAN_DIFF_MAX = 2.0;
const MAX_DIFF_MAX = 32;

const here = dirname(fileURLToPath(import.meta.url));
const baselinePath = join(here, '..', 'test', 'baselines', 'webgl-smoke.rgba');
const updateBaseline = process.argv.includes('--update-baseline');

const pageHtml = `<!doctype html>
<html><body><script>
const W = ${WIDTH}, H = ${HEIGHT};
const canvas = document.createElement('canvas');
canvas.width = W;
canvas.height = H;
const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
if (!gl) throw new Error('WebGL2 unavailable');

const vsSource = \`#version 300 es
in vec3 aPos;
in vec2 aUv;
uniform mat4 uMvp;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uMvp * vec4(aPos, 1.0);
}\`;
const fsSource = \`#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
void main() { outColor = texture(uTex, vUv); }\`;

function shader(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error('shader: ' + gl.getShaderInfoLog(s));
  }
  return s;
}
const program = gl.createProgram();
gl.attachShader(program, shader(gl.VERTEX_SHADER, vsSource));
gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fsSource));
gl.linkProgram(program);
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
  throw new Error('link: ' + gl.getProgramInfoLog(program));
}
gl.useProgram(program);

// Procedural checker texture — no dependency on the asset pipeline.
const tex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, tex);
const size = 8;
const data = new Uint8Array(size * size * 4);
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const dark = (x + y) % 2 === 0;
    data[i] = dark ? 90 : 220;
    data[i + 1] = dark ? 60 : 180;
    data[i + 2] = dark ? 40 : 140;
    data[i + 3] = 255;
  }
}
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

// Cube: 6 faces, each with position + uv.
const faces = [
  [[-1,-1, 1],[ 1,-1, 1],[ 1, 1, 1],[-1, 1, 1]], // front
  [[ 1,-1,-1],[-1,-1,-1],[-1, 1,-1],[ 1, 1,-1]], // back
  [[-1, 1, 1],[ 1, 1, 1],[ 1, 1,-1],[-1, 1,-1]], // top
  [[-1,-1,-1],[ 1,-1,-1],[ 1,-1, 1],[-1,-1, 1]], // bottom
  [[ 1,-1, 1],[ 1,-1,-1],[ 1, 1,-1],[ 1, 1, 1]], // right
  [[-1,-1,-1],[-1,-1, 1],[-1, 1, 1],[-1, 1,-1]], // left
];
const uvs = [[0,0],[1,0],[1,1],[0,1]];
const verts = [];
for (const face of faces) {
  for (const idx of [0,1,2, 0,2,3]) {
    verts.push(...face[idx], ...uvs[idx]);
  }
}
const vao = gl.createVertexArray();
gl.bindVertexArray(vao);
const buf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, buf);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
const aPos = gl.getAttribLocation(program, 'aPos');
const aUv = gl.getAttribLocation(program, 'aUv');
gl.enableVertexAttribArray(aPos);
gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 20, 0);
gl.enableVertexAttribArray(aUv);
gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 20, 12);

function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const o = new Float32Array(16);
  o[0] = f / aspect; o[5] = f;
  o[10] = (far + near) / (near - far); o[11] = -1;
  o[14] = (2 * far * near) / (near - far);
  return o;
}
function rotY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]);
}
function rotX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]);
}
function mul(a, b) { // column-major a*b
  const o = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      o[col * 4 + row] = sum;
    }
  }
  return o;
}

const proj = perspective(50 * Math.PI / 180, W / H, 0.1, 100);
const view = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,-3,1]); // translate z -3
const uMvp = gl.getUniformLocation(program, 'uMvp');

gl.enable(gl.DEPTH_TEST);
gl.clearColor(0.1, 0.1, 0.12, 1.0);

window.__render = () => {
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  for (let frame = 0; frame < ${FRAMES}; frame++) {
    const mvp = mul(mul(proj, view), mul(rotX(${TILT_RAD}), rotY(frame * ${STEP_RAD})));
    gl.uniformMatrix4fv(uMvp, false, mvp);
    gl.drawArrays(gl.TRIANGLES, 0, 36);
  }
  const pixels = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return Array.from(pixels);
};
</script></body></html>`;

const browser = await chromium.launch({
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
try {
  const page = await browser.newPage();
  await page.setContent(pageHtml);
  const pixels = await page.evaluate(() => window.__render());

  if (updateBaseline) {
    mkdirSync(dirname(baselinePath), { recursive: true });
    writeFileSync(baselinePath, Buffer.from(pixels));
    console.log(`baseline written: ${baselinePath} (${pixels.length} bytes)`);
  } else {
    if (!existsSync(baselinePath)) {
      console.error(`baseline missing: ${baselinePath}`);
      console.error('run with --update-baseline to generate it');
      process.exit(2);
    }
    const baseline = readFileSync(baselinePath);
    if (baseline.length !== pixels.length) {
      console.error(`baseline size mismatch: ${baseline.length} vs ${pixels.length}`);
      process.exit(1);
    }
    let sum = 0;
    let max = 0;
    for (let i = 0; i < pixels.length; i += 1) {
      const diff = Math.abs(pixels[i] - baseline[i]);
      sum += diff;
      if (diff > max) max = diff;
    }
    const mean = sum / pixels.length;
    console.log(`pixel diff: mean=${mean.toFixed(4)} max=${max} (thresholds mean<${MEAN_DIFF_MAX} max<${MAX_DIFF_MAX})`);
    if (mean >= MEAN_DIFF_MAX || max >= MAX_DIFF_MAX) {
      console.error('FAIL: pixel diff exceeds tolerance');
      process.exit(1);
    }
    console.log('PASS: offscreen render matches baseline');
  }
} finally {
  await browser.close();
}
