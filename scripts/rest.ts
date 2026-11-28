// At rest, a tenant mustn't jitter, buzz or slowly slide (it only breathes and shifts its
// weight). Stands a crowd still (random looks, plus a crawling baby and an elder) and
// measures, on the drawn bones at 60 frames a second:
//   buzz:  frame-to-frame jerk (the second difference of each bone's drawn position and
//          angle), crowd-wide: smooth breathing is near 0, buzzing is not
//   slide: how far each torso drifts over the watch
//   npx tsx scripts/rest.ts
import * as THREE from 'three';
import { RagdollPhysics, RAPIER, randomRecipe, recipeFromEditor, FIXED_DT } from '../src/ragdoll';

const phys = await RagdollPhysics.create();
phys.world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
let seed = 42; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const base = recipeFromEditor('Base', '#3a86ff', 'calm');
const recipes = Array.from({ length: 11 }, () => randomRecipe(base, rand));
for (const [age, label] of [[0.02, 'baby'], [1, 'elder']] as const) {
  const r = recipeFromEditor(label, '#ffcb00', 'calm'); r.traits = { age, weight: 0, fitness: 0 }; recipes.push(r);
}
const rs = recipes.map((recipe, i) => phys.createRagdoll({ recipe, position: new THREE.Vector3((i % 5) * 1.6, 0, Math.floor(i / 5) * 1.6) }));
for (let i = 0; i < 240; i++) phys.step(1 / 60); // settle

const FRAMES = 300; // 5 s
type Track = { p: THREE.Vector3[]; q: THREE.Quaternion[] };
const tracks = rs.map((r: any) => [...r.parts.values()].map((): Track => ({ p: [], q: [] })));
const start = rs.map((r: any) => { const t = r.parts.get('torso').body.translation(); return new THREE.Vector2(t.x, t.z); });
for (let f = 0; f < FRAMES; f++) {
  phys.step(1 / 60);
  rs.forEach((r: any, i) => [...r.parts.values()].forEach((part: any, k) => {
    part.bone.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    part.bone.matrixWorld.decompose(p, q, new THREE.Vector3());
    tracks[i][k].p.push(p); tracks[i][k].q.push(q);
  }));
}

console.log(`physics ${Math.round(1 / FIXED_DT)} Hz, ${rs.length} tenants standing still, ${FRAMES} frames`);
// Every bone's frame-to-frame jerk, in position (mm) and angle (degrees), crowd-wide.
const mm: number[] = [], deg: number[] = [], slides: number[] = [];
const v1 = new THREE.Vector3(), v0 = new THREE.Vector3(), d0 = new THREE.Quaternion(), d1 = new THREE.Quaternion();
rs.forEach((r: any, i) => {
  for (const tr of tracks[i]) {
    for (let f = 2; f < FRAMES; f++) {
      v1.subVectors(tr.p[f], tr.p[f - 1]); v0.subVectors(tr.p[f - 1], tr.p[f - 2]);
      mm.push(v1.sub(v0).length() * 1000);
      d1.copy(tr.q[f - 1]).invert().multiply(tr.q[f]); d0.copy(tr.q[f - 2]).invert().multiply(tr.q[f - 1]);
      deg.push(2 * Math.acos(Math.min(1, Math.abs(d0.invert().multiply(d1).w))) * 57.3);
    }
  }
  if (process.env.VERBOSE) {
    const names = [...r.parts.keys()];
    const worst = tracks[i].map((tr, k) => { let m = 0, at = 0; for (let f = 2; f < FRAMES; f++) { const j = tr.p[f].clone().sub(tr.p[f - 1]).sub(tr.p[f - 1].clone().sub(tr.p[f - 2])).length() * 1000; if (j > m) { m = j; at = f; } } return { n: names[k], m, at }; }).sort((a, b) => b.m - a.m)[0];
    const t0 = r.parts.get('torso').body.translation();
    console.log(`    ${r.recipe.name.padEnd(8)} age ${r.recipe.traits.age.toFixed(2)} worst ${worst.n} ${worst.m.toFixed(2)} mm at frame ${worst.at}; slide ${(new THREE.Vector2(t0.x, t0.z).distanceTo(start[i]) * 1000).toFixed(1)} mm`);
  }
  const t = r.parts.get('torso').body.translation();
  slides.push(new THREE.Vector2(t.x, t.z).distanceTo(start[i]) * 1000);
});
const pct = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const row = (label: string, a: number[], unit: string) =>
  console.log(`  ${label.padEnd(15)} median ${pct(a, 0.5).toFixed(3)}  p95 ${pct(a, 0.95).toFixed(3)}  p99 ${pct(a, 0.99).toFixed(3)}  worst ${Math.max(...a).toFixed(3)} ${unit}`);
row('jerk, position', mm, 'mm');
row('jerk, angle', deg, '°');
row('slide in 5 s', slides, 'mm');
