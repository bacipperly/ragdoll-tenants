// Prepares a sculpted body (e.g. a Tripo T-pose model) once, offline, for the tenant skin:
//   npx tsx scripts/prepare-tenant.ts public/models/tenant-tpose.glb
// writes public/models/tenant-tpose.tenant.json next to it (local, gitignored like the model).
//
// Only the model's torso and legs are kept. Its head is replaced by the goo head and its
// arms by our own balloon arms (src/ragdoll/sculpt.ts), so neither is needed here:
//   - The arms are removed by lofting: through the band of heights the T-pose arms cross,
//     the body's cross-section is blended from the one just under the armpits to the one
//     at the neck. That leaves a smooth, sloped shoulder line with no stump or seam.
//   - Above the neck the neck's cross-section simply carries on upward; the skin builder
//     rounds it off under the head (the head sink setting), so there's never a cut edge.
// What's saved is a signed distance grid (negative inside) plus the landmarks the skin
// builder fits to the skeleton. Nothing here runs in the game.
import { writeFileSync } from 'node:fs';
import { readGlb } from './glb';

const file = process.argv[2] ?? 'public/models/tenant-tpose.glb';
const g = readGlb(file);
const P = g.positions, I = g.index;
const nTri = I.length / 3;

// ---- Bounds and slices: the outline's x extent and pieces at each height.
let minY = Infinity, maxY = -Infinity;
for (let i = 1; i < P.length; i += 3) { minY = Math.min(minY, P[i]); maxY = Math.max(maxY, P[i]); }
const H = maxY - minY;
type Slice = { y: number; pieces: [number, number][]; zMin: number; zMax: number };
function slice(y: number): Slice {
  const xs: [number, number][] = [];
  let zMin = Infinity, zMax = -Infinity;
  for (let t = 0; t < nTri; t++) {
    const pts: [number, number][] = [];
    for (let k = 0; k < 3; k++) {
      const a = I[t * 3 + k], b = I[t * 3 + ((k + 1) % 3)];
      const ya = P[a * 3 + 1], yb = P[b * 3 + 1];
      if ((ya < y) === (yb < y)) continue;
      const u = (y - ya) / (yb - ya);
      pts.push([P[a * 3] + (P[b * 3] - P[a * 3]) * u, P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * u]);
    }
    if (pts.length < 2) continue;
    xs.push([Math.min(pts[0][0], pts[1][0]), Math.max(pts[0][0], pts[1][0])]);
    for (const p of pts) { zMin = Math.min(zMin, p[1]); zMax = Math.max(zMax, p[1]); }
  }
  xs.sort((a, b) => a[0] - b[0]);
  const pieces: [number, number][] = [];
  const gap = H * 0.004;
  for (const s of xs) {
    const last = pieces[pieces.length - 1];
    if (last && s[0] <= last[1] + gap) last[1] = Math.max(last[1], s[1]); else pieces.push([s[0], s[1]]);
  }
  return { y, pieces, zMin, zMax };
}
const N = 200;
const S: Slice[] = [];
for (let i = 0; i < N; i++) S.push(slice(minY + (i + 0.5) / N * H));
const width = (s: Slice) => (s.pieces.length ? s.pieces[s.pieces.length - 1][1] - s.pieces[0][0] : 0);

// ---- Landmarks (model units, before recentring).
// Crotch: the top of the gap between the legs (the highest low slice in two pieces).
let crotchI = 0;
for (let i = 0; i < N / 2; i++) if (S[i].pieces.length === 2) crotchI = i;
const crotch = S[crotchI].y;
// Arms: in a T-pose they're the widest thing, well wider than the head; the band of
// heights where the outline reaches out that far.
const maxW = Math.max(...S.map(width));
let armLo = -1, armHi = -1;
for (let i = crotchI; i < N; i++) {
  if (width(S[i]) > maxW * 0.75) { if (armLo < 0) armLo = i; armHi = i; }
}
if (armLo < 0) throw new Error('No T-pose arms found: this script expects arms held straight out.');
// Neck: the narrowest slice between the arms' top and halfway up what's left.
let neckI = armHi + 1;
for (let i = armHi + 1; i < armHi + (N - armHi) * 0.4; i++) if (width(S[i]) < width(S[neckI])) neckI = i;
const neck = S[neckI].y;
// Centre: the torso's middle, just under the armpits (the model may be off-centre).
const under = S[Math.max(crotchI + 1, armLo - 4)];
const cx = (under.pieces[0][0] + under.pieces[under.pieces.length - 1][1]) / 2;
const belly = S[Math.round((crotchI + armLo) / 2)];
const cz = (belly.zMin + belly.zMax) / 2;
// Legs: the pieces a little below the crotch.
const legS = S[Math.max(0, crotchI - Math.round(N * 0.03))];
const legX = legS.pieces.length === 2 ? ((legS.pieces[1][0] + legS.pieces[1][1]) / 2 - (legS.pieces[0][0] + legS.pieces[0][1]) / 2) / 2 : H * 0.07;
const legR = legS.pieces.length === 2 ? (legS.pieces[1][1] - legS.pieces[1][0]) / 2 : H * 0.07;
// Head: a sphere fitted to the surface above the neck (least squares).
const headFit = (() => {
  // Algebraic fit: x² + y² + z² + D x + E y + F z + G = 0, by normal equations.
  const A = Array.from({ length: 4 }, () => new Float64Array(4)), b = new Float64Array(4);
  const yMin = neck + (maxY - neck) * 0.15;
  for (let i = 0; i < P.length; i += 3) {
    if (P[i + 1] < yMin) continue;
    const x = P[i] - cx, y = P[i + 1], z = P[i + 2] - cz;
    const row = [x, y, z, 1], rhs = -(x * x + y * y + z * z);
    for (let r = 0; r < 4; r++) { b[r] += row[r] * rhs; for (let c = 0; c < 4; c++) A[r][c] += row[r] * row[c]; }
  }
  // Gaussian elimination.
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 4; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const D = b[0] / A[0][0], E = b[1] / A[1][1], F = b[2] / A[2][2], G = b[3] / A[3][3];
  const x0 = -D / 2, y0 = -E / 2, z0 = -F / 2;
  return { x: x0, y: y0, z: z0, r: Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0 - G) };
})();

// ---- The signed distance grid, round the torso and legs only.
const cell = H / 130;
const pad = cell * 4;
const halfX = Math.max(...S.slice(0, armLo).map((s) => (s.pieces.length ? Math.max(Math.abs(s.pieces[0][0] - cx), Math.abs(s.pieces[s.pieces.length - 1][1] - cx)) : 0))) + pad;
const zLo = Math.min(...S.slice(0, neckI + 1).map((s) => s.zMin)) - cz - pad;
const zHi = Math.max(...S.slice(0, neckI + 1).map((s) => s.zMax)) - cz + pad;
// Top of the grid: a little over the neck (the skin builder rounds it off lower down).
const yTop = neck + (headFit.r * 0.6);
const ox = -halfX, oy = minY - pad, oz = zLo;
const nx = Math.ceil((2 * halfX) / cell) + 1;
const ny = Math.ceil((yTop - oy) / cell) + 1;
const nz = Math.ceil((zHi - zLo) / cell) + 1;
// Grid rows bounding the loft: a little under the armpit, and at the neck.
const armGap = cell * 2;
const jA = Math.floor((S[armLo].y - armGap - oy) / cell);
const jB = Math.ceil((neck - oy) / cell);
console.log(`${file}: ${nTri} triangles, height ${H.toFixed(4)}`);
console.log(`grid ${nx}×${ny}×${nz} at ${cell.toFixed(5)} (rows ${jA}–${jB} lofted over the arms)`);

// Triangles, recentred.
const T = new Float64Array(nTri * 9);
for (let t = 0; t < nTri; t++) for (let k = 0; k < 3; k++) {
  const v = I[t * 3 + k];
  T[t * 9 + k * 3] = P[v * 3] - cx; T[t * 9 + k * 3 + 1] = P[v * 3 + 1]; T[t * 9 + k * 3 + 2] = P[v * 3 + 2] - cz;
}
// Squared distance from p to triangle t (Ericson's closest point on a triangle).
function triDist2(t: number, px: number, py: number, pz: number): number {
  const o = t * 9;
  const ax = T[o], ay = T[o + 1], az = T[o + 2];
  const abx = T[o + 3] - ax, aby = T[o + 4] - ay, abz = T[o + 5] - az;
  const acx = T[o + 6] - ax, acy = T[o + 7] - ay, acz = T[o + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let qx: number, qy: number, qz: number;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; } else {
    const bpx = px - T[o + 3], bpy = py - T[o + 4], bpz = pz - T[o + 5];
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - T[o + 6], cpy = py - T[o + 7], cpz = pz - T[o + 8];
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) { qx = T[o + 3]; qy = T[o + 4]; qz = T[o + 5]; }
    else if (d6 >= 0 && d5 <= d6) { qx = T[o + 6]; qy = T[o + 7]; qz = T[o + 8]; }
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + abx * v; qy = ay + aby * v; qz = az + abz * v; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + acx * w; qy = ay + acy * w; qz = az + acz * w; }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
      qx = T[o + 3] + (T[o + 6] - T[o + 3]) * w; qy = T[o + 4] + (T[o + 7] - T[o + 4]) * w; qz = T[o + 5] + (T[o + 8] - T[o + 5]) * w;
    } else {
      const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
      qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
    }
  }
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return dx * dx + dy * dy + dz * dz;
}
// Triangles bucketed by height, so each point only checks those near it.
const band = cell * 12;
const buckets: number[][] = [];
const bucketOf = (y: number) => Math.floor((y - oy) / band);
for (let t = 0; t < nTri; t++) {
  const y0 = Math.min(T[t * 9 + 1], T[t * 9 + 4], T[t * 9 + 7]), y1 = Math.max(T[t * 9 + 1], T[t * 9 + 4], T[t * 9 + 7]);
  for (let b = Math.max(0, bucketOf(y0)); b <= bucketOf(y1); b++) (buckets[b] ??= []).push(t);
}
/** Unsigned distance, exact within `band` of the point's height, else a lower bound of `band`. */
function dist(px: number, py: number, pz: number): number {
  let best = band * band;
  const b = bucketOf(py);
  for (let bb = b - 1; bb <= b + 1; bb++) for (const t of buckets[bb] ?? []) {
    const d = triDist2(t, px, py, pz);
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
// Inside/outside by ray crossings along +x, one ray per grid row (y, z).
function insideRow(py: number, pz: number): number[] {
  const hits: number[] = [];
  for (let t = 0; t < nTri; t++) {
    const o = t * 9;
    // 2D point-in-triangle in (y, z), then the x where the ray meets the plane.
    const y0 = T[o + 1], z0 = T[o + 2], y1 = T[o + 4], z1 = T[o + 5], y2 = T[o + 7], z2 = T[o + 8];
    const den = (y1 - y0) * (z2 - z0) - (y2 - y0) * (z1 - z0);
    if (Math.abs(den) < 1e-20) continue;
    const u = ((py - y0) * (z2 - z0) - (y2 - y0) * (pz - z0)) / den;
    const v = ((y1 - y0) * (pz - z0) - (py - y0) * (z1 - z0)) / den;
    if (u < 0 || v < 0 || u + v > 1) continue;
    hits.push(T[o] + (T[o + 3] - T[o]) * u + (T[o + 6] - T[o]) * v);
  }
  return hits.sort((a, b) => a - b);
}

const grid = new Float32Array(nx * ny * nz);
const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
const t0 = Date.now();
const rowsToSample = (j: number) => j <= jA || j === jB;
for (let k = 0; k < nz; k++) {
  for (let j = 0; j < ny; j++) {
    if (!rowsToSample(j)) continue;
    const py = oy + j * cell, pz = oz + k * cell;
    const hits = insideRow(py + cell * 1e-3, pz + cell * 1.3e-3); // nudged off the vertices
    for (let i = 0; i < nx; i++) {
      const px = ox + i * cell;
      let inside = false;
      for (const h of hits) { if (h < px) inside = !inside; else break; }
      const d = dist(px, py, pz);
      grid[at(i, j, k)] = inside ? -d : d;
    }
  }
  if (k % 10 === 0) process.stdout.write(`  ${Math.round((k / nz) * 100)}%\r`);
}
// The loft over the arms, then the neck's section carried up to the top.
for (let k = 0; k < nz; k++) for (let j = jA + 1; j < ny; j++) {
  if (j === jB) continue;
  const t = j < jB ? (j - jA) / (jB - jA) : 1;
  const s = t * t * (3 - 2 * t); // eased, so the shoulder line meets the torso and neck smoothly
  for (let i = 0; i < nx; i++) grid[at(i, j, k)] = (1 - s) * grid[at(i, jA, k)] + s * grid[at(i, jB, k)];
}
console.log(`sampled in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// ---- Smoothing: the model is made of flat facets, which the grid would keep as faint
// lumps in the shading. A light blur along each axis ([1 2 1]/4, `passes` times) evens
// them out; it's far smaller than any feature worth keeping (the gap between the legs is
// checked below).
const passes = Number(process.argv[3] ?? 4); // 4 also brings the crotch down to where the drawing has it (13.8%)
const tmp = new Float32Array(grid.length);
for (let pass = 0; pass < passes; pass++) {
  for (const axis of [0, 1, 2]) {
    const n = [nx, ny, nz][axis], step = [1, nx, nx * ny][axis];
    tmp.set(grid);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = [i, j, k][axis];
      if (q === 0 || q === n - 1) continue;
      const p = at(i, j, k);
      grid[p] = 0.25 * tmp[p - step] + 0.5 * tmp[p] + 0.25 * tmp[p + step];
    }
  }
}

// The legs must stay apart: the lowest height where the middle (x = 0) is inside.
{
  const i0 = Math.round(-ox / cell), k0 = Math.round(-oz / cell);
  let j = 0;
  while (j < ny && grid[at(i0, j, k0)] > 0) j++;
  console.log(`legs part up to ${((oy + j * cell - minY) / H * 100).toFixed(1)}% of the height (model's crotch ${((crotch - minY) / H * 100).toFixed(1)}%)`);
}

// ---- Save: the grid as 16-bit, in units of a hundredth of a cell (clamped far away).
const q = new Int16Array(grid.length);
const unit = cell / 100;
for (let i = 0; i < grid.length; i++) q[i] = Math.max(-32767, Math.min(32767, Math.round(grid[i] / unit)));
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const out = {
  version: 1,
  source: file.split('/').pop(),
  note: 'Torso and legs only (arms lofted away, neck carried upward); see scripts/prepare-tenant.ts.',
  cell: r5(cell), unit: unit, origin: [r5(ox), r5(oy - minY), r5(oz)], size: [nx, ny, nz],
  // Heights measured from the feet; x and z from the torso's centre.
  landmarks: {
    height: r5(H), crotch: r5(crotch - minY), hip: r5(crotch - minY + legR * 0.5), armpit: r5(S[armLo].y - minY),
    armTop: r5(S[armHi].y - minY), neck: r5(neck - minY), neckHalfWidth: r5(width(S[neckI]) / 2),
    legX: r5(legX), legR: r5(legR), bellyHalfWidth: r5(width(belly) / 2), bellyHalfDepth: r5((belly.zMax - belly.zMin) / 2),
    head: { y: r5(headFit.y - minY), z: r5(headFit.z), r: r5(headFit.r) },
  },
  data: Buffer.from(q.buffer).toString('base64'),
};
const dest = file.replace(/\.glb$/i, '.tenant.json');
writeFileSync(dest, JSON.stringify(out));
console.log(`landmarks`, out.landmarks);
console.log(`wrote ${dest} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB)`);
