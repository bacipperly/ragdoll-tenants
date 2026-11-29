/*
 * Lookbook: the tenant at rest beside the drawing (source/reference/tenant/alts-01), from
 * the same four angles, with an overlay of where the two outlines differ and a score.
 * Open /lookbook.html?model=<name> on the dev server. The panel edits the sculpted body's
 * look (sculpt.ts); every change rebuilds the tenant and redraws.
 *
 * Both outlines are scaled to the same height and lined up on the feet and the middle,
 * so the score is about shape, not size.
 */
import * as THREE from 'three';
import GUI from 'lil-gui';
import {
  RagdollPhysics, RAPIER, recipeFromEditor, loadSculptedBody, setSculptedBody, calibrateSculpt,
  DEFAULT_LOOK, LOOK_RANGES, type SculptLook, type ActiveRagdoll,
} from './ragdoll';

const MODEL = new URLSearchParams(location.search).get('model') ?? 'tenant-tpose';
const REF = '/source/reference/tenant/alts-01/';
/** Each view: the drawing, and where our camera sits (the tenant faces +z). */
const VIEWS = [
  { name: 'Front', file: '01-front.png', dir: [0, 0, 1] },
  { name: 'Side (its left)', file: '02-side.png', dir: [1, 0, 0] },
  { name: 'Back', file: '03-back.png', dir: [0, 0, -1] },
  { name: '3/4 front (its left)', file: '05-left-3-4.png', dir: [Math.SQRT1_2, 0, Math.SQRT1_2] },
] as const;
const W = 360, H = 540; // panel resolution (2× the shown size)
const status = document.getElementById('status')!;

// ---- The tenant, standing still.
const physics = await RagdollPhysics.create();
physics.world.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, -0.5, 0).setFriction(0.8));
const saved = await fetch(`/models/${MODEL}.look.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
const body = await loadSculptedBody(`/models/${MODEL}.tenant.json`, saved as Partial<SculptLook>);
setSculptedBody(body);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#ffffff');
scene.add(new THREE.HemisphereLight('#ffffff', '#c9b79a', 1.7));
const key = new THREE.DirectionalLight('#fff1dc', 2.0); key.position.set(4, 8, 3);
const fill = new THREE.DirectionalLight('#e6efff', 0.7); fill.position.set(-5, 3, -4);
const rim = new THREE.DirectionalLight('#ffffff', 0.9); rim.position.set(-2, 5, 7);
scene.add(key, fill, rim);

let tenant: ActiveRagdoll | null = null;
function build() {
  calibrateSculpt(body);
  if (tenant) { scene.remove(tenant.group); physics.removeRagdoll(tenant); }
  const rc = recipeFromEditor('Look', '#ffcb00', 'calm');
  rc.traits = { age: 0.5, weight: 0, fitness: 0 };
  tenant = physics.createRagdoll({ recipe: rc, position: new THREE.Vector3(0, 0, 0), facing: 0 });
  scene.add(tenant.group);
  // Let it settle into its standing pose (breathing paused at the end, as a still).
  for (let i = 0; i < 150; i++) physics.step(1 / 60);
}

// ---- Rendering a view, and outlines.
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W * 2, H * 2, false); // rendered at twice the panel's size, then fitted down
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 20);
// Rendered into a target and read back (reading the canvas itself sometimes gives a stale frame).
const target = new THREE.WebGLRenderTarget(W * 2, H * 2, { samples: 4 });
target.texture.colorSpace = THREE.SRGBColorSpace;
const snapCanvas = document.createElement('canvas'); snapCanvas.width = W * 2; snapCanvas.height = H * 2;
function snapshot(): HTMLCanvasElement {
  renderer.setRenderTarget(target);
  renderer.render(scene, cam);
  const px = new Uint8Array(W * 2 * H * 2 * 4);
  renderer.readRenderTargetPixels(target, 0, 0, W * 2, H * 2, px);
  renderer.setRenderTarget(null);
  const img = new ImageData(W * 2, H * 2), row = W * 2 * 4;
  for (let y = 0; y < H * 2; y++) img.data.set(px.subarray((H * 2 - 1 - y) * row, (H * 2 - y) * row), y * row); // flip: GL rows go bottom up
  snapCanvas.getContext('2d')!.putImageData(img, 0, 0);
  return snapCanvas;
}

/** The pixels darker than near-white: the figure's outline, as a mask. */
function maskOf(ctx: CanvasRenderingContext2D, w: number, h: number): Uint8Array {
  const d = ctx.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const l = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    m[i] = l < 235 ? 1 : 0;
  }
  return m;
}
/** The mask's bounds: [minX, minY, maxX, maxY]. */
function bounds(m: Uint8Array, w: number, h: number): [number, number, number, number] {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
/** Draws a source fitted to the panel: same height (with a margin), feet on one line, centred on its outline. */
function fitted(src: CanvasImageSource, sw: number, sh: number): HTMLCanvasElement {
  const tmp = document.createElement('canvas'); tmp.width = sw; tmp.height = sh;
  const tc = tmp.getContext('2d', { willReadFrequently: true })!;
  tc.fillStyle = '#fff'; tc.fillRect(0, 0, sw, sh); tc.drawImage(src, 0, 0, sw, sh);
  const [x0, y0, x1, y1] = bounds(maskOf(tc, sw, sh), sw, sh);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const oc = out.getContext('2d', { willReadFrequently: true })!;
  oc.fillStyle = '#fff'; oc.fillRect(0, 0, W, H);
  const s = (H * 0.86) / (y1 - y0 + 1);
  const cx = (x0 + x1) / 2;
  oc.drawImage(tmp, W / 2 - cx * s, H * 0.93 - (y1 + 1) * s, sw * s, sh * s);
  return out;
}

const refs = await Promise.all(VIEWS.map((v) => new Promise<HTMLImageElement>((ok, bad) => {
  const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = REF + v.file;
})));

const rows = document.getElementById('rows')!;
const panels = VIEWS.map((v) => {
  const el = document.createElement('div'); el.className = 'view';
  el.innerHTML = `<h3>${v.name}<small></small></h3><div class="trio"></div><div class="labels"><div>drawing</div><div>ours</div><div>difference</div></div>`;
  const trio = el.querySelector('.trio')!;
  const cv = [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.width = W; c.height = H; trio.appendChild(c); return c; });
  rows.appendChild(el);
  return { score: el.querySelector('small')!, cv };
});
const refFitted = refs.map((im) => fitted(im, im.naturalWidth, im.naturalHeight));
const refMasks = refFitted.map((c) => maskOf(c.getContext('2d', { willReadFrequently: true })!, W, H));

function draw() {
  const t = tenant!;
  // Framed on the body (the group's bounds include helpers elsewhere): its middle, its height.
  const c = t.middle(new THREE.Vector3());
  c.y = t.dims.height / 2;
  const half = t.dims.height * 0.56;
  const scores: number[] = [];
  VIEWS.forEach((v, i) => {
    cam.left = -half * (W / H); cam.right = half * (W / H); cam.top = half; cam.bottom = -half;
    cam.position.set(c.x + v.dir[0] * 5, c.y, c.z + v.dir[2] * 5);
    cam.lookAt(c);
    cam.updateProjectionMatrix();
    const ours = fitted(snapshot(), W * 2, H * 2);
    const m = maskOf(ours.getContext('2d', { willReadFrequently: true })!, W, H), r = refMasks[i];
    const [a, b, d] = panels[i].cv.map((cv) => cv.getContext('2d')!);
    a.drawImage(refFitted[i], 0, 0); b.drawImage(ours, 0, 0);
    const img = d.createImageData(W, H);
    let both = 0, either = 0;
    for (let p = 0; p < W * H; p++) {
      const o = m[p], rr = r[p];
      const col = o && rr ? [227, 180, 0] : rr ? [47, 125, 225] : o ? [229, 57, 53] : [255, 255, 255];
      img.data.set([...col, 255], p * 4);
      if (o && rr) both++; if (o || rr) either++;
    }
    d.putImageData(img, 0, 0);
    const iou = both / Math.max(1, either);
    scores.push(iou);
    panels[i].score.textContent = `outline match ${(iou * 100).toFixed(1)}%`;
  });
  status.textContent = `${MODEL}: average outline match ${(scores.reduce((x, y) => x + y, 0) / scores.length * 100).toFixed(1)}%`;
  Object.assign(window, { lookScores: scores });
}

build();
draw();

// ---- The look panel: every change rebuilds and redraws.
const gui = new GUI({ title: 'Tenant body' });
const redo = () => { build(); draw(); };
for (const k of Object.keys(LOOK_RANGES) as (keyof SculptLook)[]) {
  const [lo, hi, step, name] = LOOK_RANGES[k];
  gui.add(body.look, k, lo, hi, step).name(name).onFinishChange(redo);
}
gui.add({ copy: async () => {
  const changed = Object.fromEntries(Object.entries(body.look).filter(([k, v]) => v !== DEFAULT_LOOK[k as keyof SculptLook]));
  const text = JSON.stringify(changed, null, 2);
  try { await navigator.clipboard.writeText(text); } catch { window.prompt(`Save as public/models/${MODEL}.look.json:`, text); }
} }, 'copy').name(`📋 Copy settings (for models/${MODEL}.look.json)`);
gui.add({ reset: () => { Object.assign(body.look, DEFAULT_LOOK); gui.controllersRecursive().forEach((c) => c.updateDisplay()); redo(); } }, 'reset').name('↺ Back to the drawing');
Object.assign(window, { body, redo, physics, tenant: () => tenant, lookDebug: { renderer, cam, scene, fitted, maskOf, bounds } });
