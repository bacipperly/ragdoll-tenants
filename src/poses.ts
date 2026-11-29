/*
 * Pose gallery: every standard pose and move at once, live, each tenant in its own
 * numbered panel, so they can be looked over side by side and pointed at ("#12, the
 * elbow"). Open /poses.html on the dev server (?model=<name> for a prepared body, as in
 * the sandbox; ?model=procedural for the generated one).
 *
 * One renderer draws every panel (a scissored viewport per panel, showing only that
 * panel's tenant). Each pose is a little loop on the shared clock: a gesture replays,
 * a walker walks then starts again, a knocked-out tenant gets back up. Pause, slow
 * motion and single steps run the physics itself slower, so what's seen is what the
 * game does, frame by frame. Click a panel to look closer and orbit round it.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  RagdollPhysics, RAPIER, recipeFromEditor, loadSculptedBody, setSculptedBody, calibrateSculpt,
  type SculptLook, type ActiveRagdoll,
} from './ragdoll';
import type { GestureName } from './ragdoll/gestures';
import type { MoodName } from './ragdoll/mood';

const MODEL = new URLSearchParams(location.search).get('model') ?? 'tenant-tpose';

// ---- The body: a prepared one if there is one (as in the sandbox), else the generated body.
if (MODEL !== 'procedural') {
  const prepared = await fetch(`./models/${MODEL}.tenant.json`, { method: 'HEAD' })
    .then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('json')).catch(() => false);
  if (prepared) {
    const saved = await fetch(`./models/${MODEL}.look.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const s = await loadSculptedBody(`./models/${MODEL}.tenant.json`, saved as Partial<SculptLook>);
    setSculptedBody(s);
    calibrateSculpt(s);
  }
}

// ---- The poses. Each runs `at(t)` with its own time into the loop (seconds); `start`
// runs when the loop begins again. Movers get their own lane, away from everyone.
type Ctx = { r: ActiveRagdoll; home: THREE.Vector3; facing: number };
interface Pose {
  name: string;
  group: string;
  /** Seconds before it starts over (0: never). */
  loop: number;
  mover?: boolean;
  setup?(c: Ctx): void;
  start?(c: Ctx): void;
  at?(c: Ctx, t: number, prev: number): void;
}
/** True once, as the loop's time passes `when`. */
const passes = (when: number, t: number, prev: number) => prev < when && t >= when;
const GESTURES: GestureName[] = ['wave', 'nod', 'shake', 'shrug', 'sigh', 'bow', 'celebrate', 'hop', 'spin', 'wiggle', 'stomp', 'slump', 'flinch', 'startle'];
const MOODS: MoodName[] = ['proud', 'excited', 'curious', 'shy', 'nervous', 'sad', 'tired', 'sulking'];
const home = (c: Ctx) => c.r.reset(c.home, c.facing);

const POSES: Pose[] = [
  { name: 'Standing', group: 'rest', loop: 0 },
  { name: 'Walk', group: 'move', loop: 7, mover: true, start: home, at: (c) => c.r.setMoveInput(1, 0, true) },
  { name: 'Run', group: 'move', loop: 5, mover: true, start: home, at: (c) => c.r.setMoveInput(1, 0, false) },
  {
    name: 'Walk in a circle', group: 'move', loop: 0, mover: true,
    at: (c, t) => c.r.setMoveInput(Math.cos(t * 0.8), -Math.sin(t * 0.8), true),
  },
  { name: 'Jump', group: 'move', loop: 3, start: home, at: (c, t, p) => { if (passes(0.8, t, p)) c.r.jump(); } },
  {
    name: 'Knocked out, gets up', group: 'fall', loop: 7, start: home,
    at: (c, t, p) => { if (passes(0.6, t, p)) c.r.setKnockedOut(true); if (passes(2.6, t, p)) c.r.setKnockedOut(false); },
  },
  {
    name: 'Shoved', group: 'fall', loop: 5, start: home,
    at: (c, t, p) => { if (passes(0.8, t, p)) c.r.push(new THREE.Vector3(3, 0.6, 0)); },
  },
  { name: 'Carrying (front)', group: 'hold', loop: 0, setup: (c) => c.r.setHolding(true, 'front') },
  { name: 'Carrying (overhead)', group: 'hold', loop: 0, setup: (c) => c.r.setHolding(true, 'overhead') },
  ...GESTURES.map((g): Pose => ({
    name: `Gesture: ${g}`, group: 'gesture', loop: 4.5,
    at: (c, t, p) => { if (passes(0.5, t, p)) c.r.playGesture(g); },
  })),
  ...MOODS.map((m): Pose => ({ name: `Mood: ${m}`, group: 'mood', loop: 0, setup: (c) => c.r.setMood(m, 1) })),
];

// ---- The world: every tenant on its own spot, far enough apart not to meet.
const physics = await RagdollPhysics.create();
physics.world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0).setFriction(0.8));

const scene = new THREE.Scene();
scene.background = new THREE.Color('#e9e7e3');
scene.add(new THREE.HemisphereLight('#ffffff', '#c9b79a', 1.7));
const sun = new THREE.DirectionalLight('#fff1dc', 2.0); sun.position.set(4, 8, 3);
const fill = new THREE.DirectionalLight('#e6efff', 0.7); fill.position.set(-5, 3, -4);
const rim = new THREE.DirectionalLight('#ffffff', 0.9); rim.position.set(-2, 5, 7);
scene.add(sun, fill, rim);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: '#f1ebdf', roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
// A soft contact shadow under each tenant (one shadow map can't cover them all crisply).
const blobTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(60,50,35,0.35)'); grad.addColorStop(1, 'rgba(60,50,35,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const blobMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false });

const COLS_SPACING = 4;
interface Panel {
  pose: Pose; ctx: Ctx; el: HTMLElement; time: HTMLElement; blob: THREE.Mesh;
  t: number; focus: THREE.Vector3;
}
const grid = document.getElementById('grid')!;
const panels: Panel[] = POSES.map((pose, i) => {
  const pos = pose.mover
    ? new THREE.Vector3(-20, 0, 40 + i * 6) // a lane of its own
    : new THREE.Vector3((i % 8) * COLS_SPACING, 0, Math.floor(i / 8) * COLS_SPACING);
  const rc = recipeFromEditor(`#${i + 1}`, '#ffcb00', 'calm');
  const r = physics.createRagdoll({ recipe: rc, position: pos.clone(), facing: 0 });
  scene.add(r.group);
  const blob = new THREE.Mesh(blobGeo, blobMat); blob.position.y = 0.003; scene.add(blob);
  const ctx: Ctx = { r, home: pos, facing: 0 };
  pose.setup?.(ctx);
  const el = document.createElement('div'); el.className = 'cell';
  el.innerHTML = `<div class="label"><b>${i + 1}</b>${pose.name}<small></small></div><button class="back">✕ Back to all</button>`;
  grid.appendChild(el);
  const panel: Panel = { pose, ctx, el, time: el.querySelector('small')!, blob, t: 0, focus: r.drawnMiddle(new THREE.Vector3()) };
  el.addEventListener('click', (e) => { if (!focused) { e.stopPropagation(); focusOn(panel); } });
  el.querySelector('.back')!.addEventListener('click', (e) => { e.stopPropagation(); focusOn(null); });
  return panel;
});
// Lay the grid out to suit the window: roughly square panels.
function layout() {
  const n = panels.length, w = grid.clientWidth, h = grid.clientHeight || 1;
  let best = 1, bestSize = 0;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols), size = Math.min(w / cols, h / rows / 1.15);
    if (size > bestSize) { bestSize = size; best = cols; }
  }
  grid.style.gridTemplateColumns = `repeat(${best}, 1fr)`;
  grid.style.gridTemplateRows = `repeat(${Math.ceil(n / best)}, 1fr)`;
}

// ---- Settle everyone into standing before the first frame.
for (let i = 0; i < 90; i++) physics.step(1 / 60);

// ---- Cameras: one per panel, all from the chosen angle; the focused panel orbits.
const ANGLES: Record<string, [number, number, number]> = {
  'Front': [0, 0.12, 1], '3/4': [0.7, 0.15, 0.7], 'Side': [1, 0.1, 0], 'Back': [0, 0.12, -1], 'Back 3/4': [-0.7, 0.15, -0.7], 'Above': [0.45, 0.75, 0.55],
};
let angle = '3/4';
const cam = new THREE.PerspectiveCamera(30, 1, 0.05, 60);
const focusCam = new THREE.PerspectiveCamera(30, 1, 0.05, 60);
let focused: Panel | null = null;
let orbit: OrbitControls | null = null;
const dir = new THREE.Vector3(), tmp = new THREE.Vector3();

function focusOn(p: Panel | null) {
  focused?.el.classList.remove('focused');
  orbit?.dispose(); orbit = null;
  focused = p;
  grid.classList.toggle('focus', !!p);
  if (p) {
    p.el.classList.add('focused');
    const d = ANGLES[angle];
    dir.set(d[0], d[1], d[2]).normalize();
    focusCam.position.copy(p.focus).addScaledVector(dir, viewDistance(p, 1));
    orbit = new OrbitControls(focusCam, p.el);
    orbit.target.copy(p.focus);
    orbit.enableDamping = true;
    orbit.update();
  }
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') focusOn(null);
  else if (e.code === 'Space') { e.preventDefault(); setPaused(!paused); }
  else if (e.key === 'ArrowRight') stepOnce();
  else if (e.key.toLowerCase() === 's') toggleSkeleton();
});

/** How far back the camera sits to frame the tenant with room for arms up and jumps. */
function viewDistance(p: Panel, aspect: number): number {
  const h = p.ctx.r.dims.height * 1.45;
  const fit = h / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  return aspect < 1 ? fit / aspect : fit;
}

// ---- Controls.
const bar = (id: string) => document.getElementById(id)!;
const button = (parent: HTMLElement, text: string, on: () => void) => {
  const b = document.createElement('button'); b.textContent = text; b.onclick = on; parent.appendChild(b); return b;
};
const angleButtons = Object.keys(ANGLES).map((a) => button(bar('angles'), a, () => {
  angle = a; angleButtons.forEach((b) => b.classList.toggle('on', b.textContent === a));
  if (focused) focusOn(focused);
}));
angleButtons.find((b) => b.textContent === angle)!.classList.add('on');
let speed = 1;
const SPEEDS: [string, number][] = [['1×', 1], ['½×', 0.5], ['¼×', 0.25], ['⅒×', 0.1]];
const speedButtons = SPEEDS.map(([label, v]) => button(bar('speeds'), label, () => {
  speed = v; speedButtons.forEach((b) => b.classList.toggle('on', b.textContent === label));
}));
speedButtons[0].classList.add('on');
let paused = false;
function setPaused(p: boolean) { paused = p; bar('pause').textContent = p ? '▶ Play' : '❚❚ Pause'; bar('pause').classList.toggle('on', p); }
bar('pause').onclick = () => setPaused(!paused);
let stepRequested = false;
function stepOnce() { setPaused(true); stepRequested = true; }
bar('step').onclick = stepOnce;
let skeleton = false;
function toggleSkeleton() { skeleton = !skeleton; for (const p of panels) p.ctx.r.setShowSkeleton(skeleton); bar('skeleton').classList.toggle('on', skeleton); }
bar('skeleton').onclick = toggleSkeleton;
bar('restart').onclick = () => {
  for (const p of panels) { p.t = 0; p.ctx.r.setKnockedOut(false); p.ctx.r.setMoveInput(0, 0); home(p.ctx); p.pose.start?.(p.ctx); }
  simTime = 0;
};

// ---- Each frame: advance the poses and the physics (slowed, paused or stepped), then
// draw each panel in its own viewport.
const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setScissorTest(true);
let simTime = 0, last = performance.now();
const clock = bar('clock');

function advance(dt: number) {
  for (const p of panels) {
    const prev = p.t;
    p.t += dt;
    if (p.pose.loop > 0 && p.t >= p.pose.loop) { p.t -= p.pose.loop; p.pose.start?.(p.ctx); p.pose.at?.(p.ctx, p.t, -1); continue; }
    p.pose.at?.(p.ctx, p.t, prev);
  }
  physics.step(dt);
  simTime += dt;
}

function frame(now: number) {
  const real = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (!paused) advance(real * speed);
  else if (stepRequested) { advance(1 / 60); stepRequested = false; }

  const W = innerWidth, H = innerHeight;
  if (canvas.width !== Math.floor(W * renderer.getPixelRatio()) || canvas.height !== Math.floor(H * renderer.getPixelRatio())) {
    renderer.setSize(W, H, false);
    layout();
  }
  renderer.setScissor(0, 0, W, H); renderer.setViewport(0, 0, W, H); renderer.clear();

  for (const p of panels) {
    const r = p.ctx.r;
    // Follow the tenant, smoothed so the camera doesn't wobble with it.
    r.drawnMiddle(tmp);
    p.blob.position.set(tmp.x, 0.003, tmp.z);
    tmp.y += r.dims.height * 0.12; // the body's middle is low: aim between it and the head
    // (Anything that travels is followed closely, or it leaves the picture.)
    const follow = p.pose.mover ? 20 : p.pose.group === 'move' || p.pose.group === 'fall' ? 12 : 5;
    p.focus.lerp(tmp, paused ? 1 : 1 - Math.exp(-real * speed * follow));
    const s = r.dims.height * 0.9; p.blob.scale.set(s, 1, s);
    p.time.textContent = p.pose.loop > 0 ? `${p.t.toFixed(2)} s of ${p.pose.loop} s` : `${simTime.toFixed(1)} s`;
  }

  for (const p of panels) {
    if (focused && p !== focused) continue;
    const rect = p.el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const aspect = rect.width / rect.height;
    let c = cam;
    if (p === focused && orbit) {
      // The orbit keeps its angle and zoom while its centre follows the tenant.
      tmp.subVectors(p.focus, orbit.target);
      orbit.target.add(tmp); focusCam.position.add(tmp);
      orbit.update();
      c = focusCam;
    } else {
      const d = ANGLES[angle];
      dir.set(d[0], d[1], d[2]).normalize();
      cam.position.copy(p.focus).addScaledVector(dir, viewDistance(p, aspect));
      cam.lookAt(p.focus);
    }
    c.aspect = aspect; c.updateProjectionMatrix();
    // Only this panel's tenant (and its shadow) in the picture.
    for (const q of panels) { q.ctx.r.group.visible = q === p; q.blob.visible = q === p; }
    const y = H - rect.bottom;
    renderer.setViewport(rect.left, y, rect.width, rect.height);
    renderer.setScissor(rect.left, y, rect.width, rect.height);
    renderer.render(scene, c);
  }
  for (const q of panels) { q.ctx.r.group.visible = true; q.blob.visible = true; }
  clock.textContent = `${simTime.toFixed(1)} s${paused ? ' · paused' : speed !== 1 ? ` · ${speed}×` : ''}`;
  requestAnimationFrame(frame);
}
layout();
requestAnimationFrame(frame);
Object.assign(window, { physics, panels, focusOn });
