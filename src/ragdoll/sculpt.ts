/*
 * A sculpted body: the tenant's torso and legs, with our own balloon arms and the goo head.
 * By default (`cartoon` 1) the torso and legs are a simple shape traced off the drawing (a
 * soft gourd on two round legs, see TORSO below); `cartoon` 0 uses the model's own sculpt
 * (e.g. made with Tripo), and in between mixes the two.
 *
 * The model is prepared once, offline, by scripts/prepare-tenant.ts: its torso and legs
 * become a signed distance grid, with the T-pose arms lofted away and no head. Here that
 * grid is fitted to the tenant's skeleton and handed to the blended skin (blendskin.ts)
 * as one more shape, alongside two balloon arms. The skin builder joins them with soft
 * fillets and meshes the result in one piece, so nothing is ever cut or patched:
 *   - the body's top is rounded off under the head (how far up: `headSink`), so there's
 *     no neck, no gap and no cut edge for the head to sit on;
 *   - the arms are fixed shapes set by the numbers in `look` (measured from the drawing,
 *     not re-measured from the mesh), so they're the same every time.
 *
 * The look's numbers are shares of the tenant's full height (feet to the top of the
 * head) unless they say otherwise, so they read straight off a front view of the drawing.
 */
import * as THREE from 'three';
import type { CustomShape, Shape } from './blendskin';
import { bodyDims, setProportionCalibration, type BodyDims } from './proportions';
import { PROPORTIONS } from './config';

export interface SculptLook {
  /**
   * The head's diameter (share of the height). The head sits on top, so this also fixes
   * where its underside is: 1 − headSize of the way up.
   */
  headSize: number;
  /** How far the body's rounded top reaches up into the head, in head radii. */
  headSink: number;
  /** Where the body's surface meets the head's, as a height (share of the height). */
  contact: number;
  /** Scales the body front to back (the model can be shallower than the drawing). */
  bodyDepth: number;
  /** Scales the body side to side. */
  bodyWidth: number;
  /** The chest's top, under the head: half its width (share of the height), and its depth × that. */
  chestWidth: number;
  chestDepth: number;
  /** Arm: from its top to its tip (share of the height). */
  armLength: number;
  /** Arm thickness seen from the front (share of the height), and its depth seen from the side, × that. */
  armThickness: number;
  armDepth: number;
  /** How much fuller the lower end is, and how much slimmer the top (where it tucks under the head), ×. */
  armSwell: number;
  armRoot: number;
  /** How softly the arm's top melts into the shoulder (× the arm's radius). */
  armBlend: number;
  /** How far the arm's top sits above the shoulder joint (share of the height). */
  armTop: number;
  /** The shoulder joint: out from the middle, and forward (+) or back (−) of it (shares of the height). */
  armX: number;
  armZ: number;
  /** How far the arms hang out from the body at rest (rad), and the lower arm's bend (rad). */
  armOut: number;
  armCurl: number;
  /** Where the knee sits, as a share of the leg from the foot. */
  kneeHeight: number;
  /**
   * How cartoon the torso and legs are: 1 is the simple shape traced off the drawing (a
   * soft gourd on two round legs), 0 the model's own sculpt, in between a mix.
   */
  cartoon: number;
  /** The cartoon legs' thickness ×. */
  legThickness: number;
}

/**
 * The look as measured off the drawing (source/reference/tenant/alts-01, front, side and
 * back) and checked in the lookbook (lookbook.html): plain round arms, hung out at the
 * drawing's angle from just under the head, so the arms and head make the shoulders.
 * The arms pivot just inside the body's surface (armX: deeper in, raising an arm drags the
 * body's side up with it, like a wing). Their slim rounded tops (armRoot) reach well up
 * into the head (armTop), so no knob shows under it: just a slope down into the arms.
 * armOut is more than the arms' angle at rest: they sag a little under their own weight.
 */
export const DEFAULT_LOOK: SculptLook = {
  headSize: 0.518,
  headSink: 0.35,
  contact: 0.491,
  bodyDepth: 1,
  bodyWidth: 1,
  chestWidth: 0.125,
  chestDepth: 0.85,
  armLength: 0.365,
  armThickness: 0.112,
  armDepth: 1.05,
  armSwell: 1,
  armRoot: 0.7,
  armBlend: 0.6,
  armTop: 0.09,
  armX: 0.12,
  armZ: -0.03,
  armOut: 0.57,
  armCurl: 0,
  kneeHeight: 0.75,
  cartoon: 1,
  legThickness: 1.03,
};

/** Slider ranges for each look setting: [min, max, step, label]. */
export const LOOK_RANGES: Record<keyof SculptLook, [number, number, number, string]> = {
  headSize: [0.4, 0.7, 0.002, 'head size (× height)'],
  headSink: [0, 0.8, 0.01, 'head sink (× head radius)'],
  contact: [0.42, 0.56, 0.002, 'body top (× height)'],
  bodyWidth: [0.8, 1.3, 0.01, 'body width ×'],
  chestWidth: [0.06, 0.16, 0.002, 'chest top half-width (× height)'],
  chestDepth: [0.5, 1.4, 0.01, 'chest top depth (× width)'],
  bodyDepth: [0.8, 1.5, 0.01, 'body depth ×'],
  armLength: [0.18, 0.45, 0.002, 'arm length (× height)'],
  armThickness: [0.05, 0.14, 0.002, 'arm thickness (× height)'],
  armDepth: [0.8, 2, 0.01, 'arm depth (× thickness)'],
  armSwell: [0.9, 1.4, 0.01, 'arm tip fullness ×'],
  armRoot: [0.6, 1.2, 0.01, 'arm top slimness ×'],
  armBlend: [0.2, 2, 0.05, 'shoulder blend (× arm radius)'],
  armTop: [0, 0.12, 0.002, 'arm top above shoulder (× height)'],
  armX: [0.04, 0.2, 0.002, 'shoulder out (× height)'],
  armZ: [-0.08, 0.08, 0.002, 'shoulder fwd/back (× height)'],
  armOut: [0, 1.4, 0.01, 'arms out at rest (rad)'],
  armCurl: [0, 0.4, 0.01, 'lower arm bend at rest (rad)'],
  kneeHeight: [0.3, 0.85, 0.01, 'knee height (share of leg)'],
  cartoon: [0, 1, 0.01, 'cartoon body (0 model → 1 drawing)'],
  legThickness: [0.7, 1.4, 0.01, 'leg thickness ×'],
};

export interface SculptLandmarks {
  height: number; crotch: number; hip: number; armpit: number; armTop: number; neck: number;
  neckHalfWidth: number; legX: number; legR: number; bellyHalfWidth: number; bellyHalfDepth: number;
  head: { y: number; z: number; r: number };
}

export interface SculptedBody {
  name: string;
  /** The grid: origin (model units, feet at 0), cell size, counts, values in `unit`s. */
  origin: [number, number, number];
  cell: number;
  size: [number, number, number];
  unit: number;
  grid: Int16Array;
  landmarks: SculptLandmarks;
  /** Live: the sandbox's sliders edit it (rebuild the tenants to see a change). */
  look: SculptLook;
}

let current: SculptedBody | null = null;
/** The sculpted body new tenants are built from (null: the generated body). */
export function setSculptedBody(s: SculptedBody | null): void { current = s; }
export function sculptedBody(): SculptedBody | null { return current; }
/** Identifies the sculpted body and its look, for sharing skins ('' when there's none). */
export function sculptKey(): string {
  return current ? `${current.name}|${Object.values(current.look).map((n) => n.toFixed(4)).join(',')}` : '';
}

/** Reads a prepared body (models/<name>.tenant.json), with any look overrides saved beside it. */
export async function loadSculptedBody(url: string, look: Partial<SculptLook> = {}): Promise<SculptedBody> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return parseSculptedBody(url.split('/').pop()!.replace(/\.tenant\.json$/, ''), await r.json(), look);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseSculptedBody(name: string, j: any, look: Partial<SculptLook> = {}): SculptedBody {
  if (j.version !== 1) throw new Error(`${name}: unknown prepared body version ${j.version}`);
  const bytes = Uint8Array.from(atob(j.data), (c) => c.charCodeAt(0));
  const grid = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  return {
    name, origin: j.origin, cell: j.cell, size: j.size, unit: j.unit, grid: grid.slice(),
    landmarks: j.landmarks, look: { ...DEFAULT_LOOK, ...look },
  };
}

/**
 * The model's full height in its own units, with our head on it: the body's top meets
 * the head at `contact` of the way up, and the model's body ends at its neck.
 */
function modelHeight(s: SculptedBody): number { return s.landmarks.neck / s.look.contact; }

/**
 * Targets for fitting our proportions to this body (shares of the full height), for
 * proportions.ts's calibration: the hips, head and arms where the drawing has them.
 */
export function sculptTargets(s: SculptedBody) {
  const H = modelHeight(s), L = s.look;
  return {
    head: L.headSize,
    headBottom: 1 - L.headSize,
    hip: s.landmarks.hip / H,
    // The arm's bones: from the shoulder joint to the tip.
    armLen: L.armLength - L.armTop,
    armX: L.armX,
  };
}

type ProportionKey = keyof typeof PROPORTIONS;

/**
 * Fits our proportions to the sculpted body and the drawing (an adult's hips, head and
 * arms where they are there), and sets that calibration. Returns the multipliers.
 */
export function calibrateSculpt(s: SculptedBody): Partial<Record<ProportionKey, number>> {
  const T = sculptTargets(s);
  const adult = { age: 0.5, weight: 0, fitness: 0 };
  const f: Partial<Record<ProportionKey, number>> = { headSize: 1, legLength: 1, bodyHeight: 1, armLength: 1, shoulderWidth: 1 };
  setProportionCalibration({}, s.look.kneeHeight);
  const nudge = (k: ProportionKey, target: number, now: number) => {
    if (target > 0 && now > 0) f[k] = Math.min(4, Math.max(0.25, f[k]! * target / now));
  };
  for (let it = 0; it < 24; it++) {
    const P = { ...PROPORTIONS };
    for (const k in f) P[k as ProportionKey] *= f[k as ProportionKey]!;
    const D = bodyDims(P, adult), h = D.height;
    nudge('headSize', T.head, (2 * D.headR) / h);
    nudge('legLength', T.hip, D.hipY / h);
    nudge('bodyHeight', T.headBottom - T.hip, (D.headY - D.headR - D.hipY) / h);
    nudge('armLength', T.armLen, (D.upperArmLen + D.forearmLen + D.forearmR) / h);
    nudge('shoulderWidth', T.armX, D.shoulderX / h);
  }
  for (const k in f) f[k as ProportionKey] = Math.round(f[k as ProportionKey]! * 1e4) / 1e4;
  setProportionCalibration(f, s.look.kneeHeight);
  setSculptAdult(bodyDims(PROPORTIONS, adult).bellyR);
  return f;
}

const smooth = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b);

/** Polynomial smooth maximum: rounds off where two surfaces meet, over about k. */
function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

/**
 * The sculpted body's shapes for one tenant: the torso and legs (from the grid) and two
 * balloon arms, in the skeleton's rest pose.
 */
export function sculptShapes(s: SculptedBody, D: BodyDims, bone: (name: string) => number): { shapes: Shape[]; cell: number } {
  const L = s.look, M = s.landmarks;
  const h = D.height;
  const belly = bone('torso'), chest = bone('chest');
  const thigh = [bone('thighL'), bone('thighR')], shin = [bone('shinL'), bone('shinR')];
  const shapes: Shape[] = [];

  // ---- Torso and legs: the grid, fitted to the skeleton.
  // Heights: feet → the floor, hips → the hip joints, the neck → where the head meets the
  // body; in between, in proportion. Widths: in proportion to the height, so the drawing's
  // shape is kept (traits that change the belly's width widen it with them).
  const topW = D.headY - D.headR + (L.contact - (1 - L.headSize)) / (L.headSize / 2) * D.headR;
  const sLow = D.hipY / M.hip, sHigh = (topW - D.hipY) / (M.neck - M.hip);
  const sXZ = (h / modelHeight(s)) * (D.bellyR / defaultBellyR(D));
  const sx = sXZ * L.bodyWidth, sz = sXZ * L.bodyDepth;
  const sMin = Math.min(sLow, sHigh, sx, sz);
  const toModelY = (y: number) => (y < D.hipY ? y / sLow : M.hip + (y - D.hipY) / sHigh);
  const [ox, oy, oz] = s.origin, c = s.cell, [nx, ny, nz] = s.size, G = s.grid, unit = s.unit;
  // The top, rounded off inside the head: how high, and over how much.
  const cutY = D.headY - D.headR + L.headSink * D.headR;
  const round = 0.35 * D.headR;
  const far = 4 * c;
  /**
   * The grid's signed distance at a model-space point: a cubic B-spline through the grid
   * (smooth, so the skin's normals are too; trilinear leaves a faint checker in the
   * shading). Beyond the grid's sides, a lower bound; above its top, the last row carries on.
   */
  const wx = new Float64Array(4), wy = new Float64Array(4), wz = new Float64Array(4);
  const ix = new Int32Array(4), iy = new Int32Array(4), iz = new Int32Array(4);
  const weights = (f: number, n: number, w: Float64Array, idx: Int32Array) => {
    const i = Math.floor(f), t = f - i, t2 = t * t, t3 = t2 * t;
    w[0] = (1 - t) ** 3 / 6; w[1] = (3 * t3 - 6 * t2 + 4) / 6; w[2] = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6; w[3] = t3 / 6;
    for (let k = 0; k < 4; k++) idx[k] = Math.min(n - 1, Math.max(0, i - 1 + k));
  };
  const sample = (mx: number, my: number, mz: number): number => {
    const fx = (mx - ox) / c, fy = (my - oy) / c, fz = (mz - oz) / c;
    const cx = Math.min(Math.max(fx, 0), nx - 1), cy = Math.min(Math.max(fy, 0), ny - 1), cz = Math.min(Math.max(fz, 0), nz - 1);
    const outside = Math.hypot(fx - cx, fz - cz, Math.min(0, fy - cy)) * c;
    weights(cx, nx, wx, ix); weights(cy, ny, wy, iy); weights(cz, nz, wz, iz);
    let d = 0;
    for (let k = 0; k < 4; k++) {
      const zk = nx * ny * iz[k];
      for (let j = 0; j < 4; j++) {
        const row = zk + nx * iy[j], wjk = wz[k] * wy[j];
        d += wjk * (wx[0] * G[row + ix[0]] + wx[1] * G[row + ix[1]] + wx[2] * G[row + ix[2]] + wx[3] * G[row + ix[3]]);
      }
    }
    d *= unit;
    return outside > 0 ? Math.max(d, far) + outside : d;
  };
  const Hm = modelHeight(s), legXs = M.legX / Hm;
  // The box holds both the grid and the cartoon shape (CARTOON_REACH shares out from the middle).
  const reach = CARTOON_REACH * Hm;
  const bodyMin = new THREE.Vector3(Math.min(ox, -reach) * sx, -0.01 * h, Math.min(oz, -reach) * sz);
  const bodyMax = new THREE.Vector3(Math.max(ox + (nx - 1) * c, reach) * sx, cutY + 0.01 * h, Math.max(oz + (nz - 1) * c, reach) * sz);
  // Bones: the belly and chest above, the legs below, each side to its own leg.
  const kneeY = D.hipY - D.thighLen;
  const blendH = 0.033 * h;
  const legX = M.legX * sx;
  const chestA = L.chestWidth * h * (sXZ / (h / modelHeight(s))), chestB = chestA * L.chestDepth;
  const chestZ = 0;
  const taperFrom = M.hip + (M.armpit - M.hip) * 0.7;
  const body: CustomShape = {
    min: bodyMin, max: bodyMax,
    distance(x, y, z) {
      const my = toModelY(y);
      let d = 0;
      if (L.cartoon < 1) {
        d = sample(x / sx, my, z / sz) * sMin;
        // Up the chest: eased from the model's own shape into the drawing's narrow, rounded
        // chest top under the head (the arms make the shoulders). Starting below the
        // armpits, so it blends in without a ridge.
        if (my > taperFrom) {
          const t = THREE.MathUtils.clamp((my - taperFrom) / (M.neck - taperFrom), 0, 1);
          const ex = x / chestA, ez = (z - chestZ) / chestB;
          const e = (Math.sqrt(ex * ex + ez * ez) - 1) * Math.min(chestA, chestB);
          d += (e - d) * t * t * (3 - 2 * t);
        }
      }
      if (L.cartoon > 0) {
        // The drawing's simple shape, in shares of the height (the same fit as the grid's).
        const dc = cartoonDistance(x / (sx * Hm), my / Hm, z / (sz * Hm), legXs, L.legThickness) * Hm * sMin;
        d = L.cartoon >= 1 ? dc : d + (dc - d) * L.cartoon;
      }
      return smax(d, y - cutY, round);
    },
    weigh(x, y, z, add) {
      // Up the body: belly → chest across the spine.
      const up = smooth(y, D.spineY - 0.05 * h, D.spineY + 0.05 * h);
      // Down into the legs: thigh below the hip, shin below the knee.
      const leg = 1 - smooth(y, D.hipY - blendH, D.hipY + blendH);
      const lower = 1 - smooth(y, kneeY - blendH, kneeY + blendH);
      const left = smooth(x, -0.35 * legX, 0.35 * legX);
      const trunk = 1 - leg;
      add(belly, trunk * (1 - up));
      add(chest, trunk * up);
      for (let side = 0; side < 2; side++) {
        const share = leg * (side === 0 ? left : 1 - left);
        add(thigh[side], share * (1 - lower));
        add(shin[side], share * lower);
      }
      void z;
    },
    cloth(x, y, z, out) {
      const leg = 1 - smooth(y, D.hipY - blendH, D.hipY + blendH);
      out[0] = 1 - leg;
      out[1] = leg;
      out[2] = THREE.MathUtils.clamp((D.hipY - y) / D.hipY, 0, 1);
      out[3] = Math.atan2(x - Math.sign(x) * legX, z);
    },
  };
  shapes.push({ profile: [], cx: 0, cz: 0, yOffset: 0, squashZ: 1, group: 'body', blend: 0, region: 0, influence: () => [belly, belly, 1, 0], custom: body });

  // ---- Arms: long balloons, round and even all the way down, rounded at both ends.
  // Built hanging straight from the shoulder joint (the skeleton's rest pose); the physics then holds them out by armOut, as in the drawing.
  const r = (L.armThickness / 2) * h;
  const top = L.armTop * h, len = L.armLength * h;
  const profile = balloon(len, r, L.armSwell, L.armRoot).map(([y, rr]) => [y + top - len, rr] as const);
  const elbowY = D.shoulderY - D.upperArmLen;
  for (const [side, sxn] of [['L', 1], ['R', -1]] as const) {
    const upper = bone(`upperArm${side}`), fore = bone(`forearm${side}`);
    const px = sxn * D.shoulderX, pz = L.armZ * h;
    shapes.push({
      profile, cx: px, cz: pz, yOffset: D.shoulderY, squashZ: L.armDepth,
      group: 'limb', blend: L.armBlend * r, region: 2,
      // Built swung out (see blendskin.ts), so they don't melt into the body's sides: what
      // touches the body when the skin is built moves with it when the arm goes up (wings).
      swing: { px, py: D.shoulderY, angle: sxn * ARM_BUILD_ANGLE, bones: [upper, fore] },
      // Melting into the shoulder at the top only.
      root: { x: px, y: D.shoulderY + top - r, z: pz, radius: (0.6 + L.armBlend) * r },
      influence: (y) => y > (D.shoulderY + elbowY) / 2
        ? blend(upper, chest, y, D.shoulderY + top - 0.9 * r, 0.5 * r)
        : blend(fore, upper, y, elbowY, 0.08 * h),
    });
  }
  // About the generated body's detail (~18k triangles).
  return { shapes, cell: h / 100 };
}

// ---- The cartoon torso and legs, traced off the drawing (alts-01, front, side and back),
// in shares of the full height: a soft gourd for the torso, round to the eye from every
// side, on two round legs a little deeper than wide. No chest, hips or shoulders: the
// arms and the head make those.

/** The torso's outline from its bottom to its top (which ends up inside the head): [radius, height]. */
const TORSO: [number, number][] = [
  [0, 0.125], [0.05, 0.13], [0.09, 0.155], [0.125, 0.195], [0.145, 0.24], [0.15, 0.28], [0.147, 0.32],
  [0.14, 0.36], [0.13, 0.4], [0.117, 0.44], [0.102, 0.48], [0.085, 0.52], [0.06, 0.56], [0.03, 0.59], [0, 0.6],
];
/**
 * From the front the torso is wider than it is deep, most at the hips, narrowing up to the
 * head: no chest or shoulders, just the arms coming out of its sides. Width × depth, every TORSO_WIDE_STEP of height from TORSO_WIDE_FROM,
 * a smooth curve through them (Catmull-Rom: no flat spots, so no ripples down the sides).
 */
const TORSO_WIDE = [1.16, 1.16, 1.12, 1.08, 1.05, 1.02, 1.0, 0.97, 0.95];
const TORSO_WIDE_FROM = 0.15, TORSO_WIDE_STEP = 0.05;
function torsoWide(y: number): number {
  const T = TORSO_WIDE, n = T.length;
  const f = Math.min(Math.max((y - TORSO_WIDE_FROM) / TORSO_WIDE_STEP, 0), n - 1);
  const i = Math.min(Math.floor(f), n - 2), t = f - i;
  const p0 = T[Math.max(0, i - 1)], p1 = T[i], p2 = T[i + 1], p3 = T[Math.min(n - 1, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}
/** The legs: a rounded cone from the foot (radius, height of its centre) up into the torso. */
const LEG_FOOT_R = 0.052, LEG_TOP_R = 0.072, LEG_TOP_Y = 0.21, LEG_DEPTH = 1.25;
/** How softly the legs melt into the torso. */
const LEG_JOIN = 0.04;
/** How far out from the middle the cartoon reaches, at most (for the skin's box). */
const CARTOON_REACH = 0.24;

/** The torso outline as a fine polyline (a Catmull-Rom curve through TORSO), as flat [r, y] pairs. */
const TORSO_LINE = (() => {
  const out: number[] = [], P = TORSO, n = 10;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      for (let a = 0; a < 2; a++) {
        out.push(0.5 * (2 * p1[a] + (-p0[a] + p2[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 + (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * t3));
      }
    }
  }
  out.push(0, P[P.length - 1][1]);
  for (let i = 0; i < out.length; i += 2) out[i] = Math.max(0, out[i]);
  return Float64Array.from(out);
})();

/** Signed distance from (r, y) to the torso's outline turned round the vertical (negative inside). */
function torsoDistance(r: number, y: number): number {
  const L = TORSO_LINE;
  let best = Infinity, inside = false;
  for (let i = 0; i < L.length - 2; i += 2) {
    const ar = L[i], ay = L[i + 1], br = L[i + 2], by = L[i + 3];
    const er = br - ar, ey = by - ay, pr = r - ar, py = y - ay;
    const t = Math.min(1, Math.max(0, (pr * er + py * ey) / (er * er + ey * ey || 1)));
    const dr = pr - er * t, dy = py - ey * t, dd = dr * dr + dy * dy;
    if (dd < best) best = dd;
    // Inside: an odd number of crossings on the way out (towards +r).
    if ((ay > y) !== (by > y) && r < ar + ((y - ay) / (by - ay)) * er) inside = !inside;
  }
  const d = Math.sqrt(best);
  return inside ? -d : d;
}

/** Signed distance to a rounded cone: from a sphere r1 at height y1 to r2 at y2 (iq's). */
function roundCone(px: number, py: number, y1: number, r1: number, y2: number, r2: number): number {
  const hh = y2 - y1, b = (r1 - r2) / hh, a = Math.sqrt(1 - b * b);
  const qy = py - y1, k = -b * px + a * qy;
  if (k < 0) return Math.hypot(px, qy) - r1;
  if (k > a * hh) return Math.hypot(px, qy - hh) - r2;
  return px * a + qy * b - r1;
}

/** Signed distance to the cartoon torso and legs, all in shares of the height. */
function cartoonDistance(x: number, y: number, z: number, legX: number, legScale: number): number {
  const torso = torsoDistance(Math.hypot(x / torsoWide(y), z), y);
  const r1 = LEG_FOOT_R * legScale, r2 = LEG_TOP_R * legScale;
  const lz = z / LEG_DEPTH;
  const leg = Math.min(
    roundCone(Math.hypot(x - legX, lz), y, r1, r1, LEG_TOP_Y, r2),
    roundCone(Math.hypot(x + legX, lz), y, r1, r1, LEG_TOP_Y, r2),
  );
  // Squashed front to back by LEG_DEPTH: its distances are short by up to that, so err low.
  return smin(torso, leg, LEG_JOIN);
}

/** Polynomial smooth minimum. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** The arms' build pose, swung out from hanging (rad): well clear of the body below the join. */
const ARM_BUILD_ANGLE = 0.9;

/** Blend from bone a (below) to bone b (above) across at ± half. */
function blend(a: number, b: number, y: number, at: number, half: number): [number, number, number, number] {
  const t = smooth(y, at - half, at + half);
  return [a, b, 1 - t, t];
}

/**
 * A balloon's radius profile, [height, radius] from its tip (0) to its top (len): rounded
 * at both ends, easing from a fuller tip (× swell) to a slimmer top (× root).
 */
function balloon(len: number, r: number, swell: number, root: number): [number, number][] {
  const out: [number, number][] = [];
  const rTip = r * swell, rTop = r * root;
  const n = 7;
  // Tip: a quarter circle of the fuller radius.
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * (Math.PI / 2);
    out.push([rTip - rTip * Math.cos(a), rTip * Math.sin(a)]);
  }
  // The middle eases from the tip's radius to the top's.
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    out.push([rTip + (len - rTip - rTop) * t, rTip + (rTop - rTip) * smooth(t, 0, 1)]);
  }
  // Top: a quarter circle.
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * (Math.PI / 2);
    out.push([len - rTop + rTop * Math.sin(a), rTop * Math.cos(a)]);
  }
  out[out.length - 1][1] = 0;
  out[0][1] = 0;
  return out;
}

/** The belly radius of an adult with these proportions' calibration (widths scale against it). */
let adultBellyR = 0;
function defaultBellyR(D: BodyDims): number { return adultBellyR || D.bellyR; }
/** Set once the calibration is in, from the calibrated adult's dims. */
export function setSculptAdult(bellyR: number): void { adultBellyR = bellyR; }
