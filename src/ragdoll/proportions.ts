/*
 * The body's actual dimensions, worked out from BODY/SKIN (the drawing) and the
 * PROPORTIONS multipliers. Everything that needs a size (physics bodies, joints, the
 * skin, the hover height) reads it from here, so changing a proportion moves every
 * dependent part together: longer legs lift the body, a taller body lifts the
 * shoulders and the head, and so on.
 */
import * as THREE from 'three';
import { BODY, CRAWL, PROPORTIONS, SKIN, TRAITS } from './config';
import { traitEffects } from './traits';

type Proportions = typeof PROPORTIONS;

type Traits = { age: number; weight: number; fitness: number };

/**
 * Multipliers that fit our proportions to an imported body model (see calibrate() in
 * bodyModel.ts), applied on top of everything else. Empty: no change.
 */
const CALIBRATION: Partial<Record<keyof Proportions, number>> = {};
/** Where the knee sits, as a share of the leg from the foot (null: as drawn, halfway). */
let KNEE: number | null = null;
/** @param knee where the knee sits, as a share of the leg from the foot (null: as drawn). */
export function setProportionCalibration(f: Partial<Record<keyof Proportions, number>>, knee: number | null = null): void {
  for (const k of Object.keys(CALIBRATION)) delete CALIBRATION[k as keyof Proportions];
  Object.assign(CALIBRATION, f);
  KNEE = knee;
}
export function proportionCalibration(): Readonly<Partial<Record<keyof Proportions, number>>> { return CALIBRATION; }

/** Proportions with the traits (age, weight, fitness) applied on top, then any calibration. */
function effectiveProportions(P: Proportions, T: Traits): Proportions {
  const out = traitProportions(P, T);
  for (const k in CALIBRATION) (out as Record<string, number>)[k] *= CALIBRATION[k as keyof Proportions]!;
  return out;
}

function traitProportions(P: Proportions, T: Traits): Proportions {
  const t = traitEffects(T).proportions;
  // Overall size scales every length and thickness (the face scales with the head).
  const s = t.size;
  return {
    ...P,
    headSize: P.headSize * t.headSize * s,
    headFloat: P.headFloat * s,
    bodyWidth: P.bodyWidth * t.bodyWidth * s,
    bodyHeight: P.bodyHeight * t.bodyHeight * s,
    legLength: P.legLength * t.legLength * s,
    legThickness: P.legThickness * t.legThickness * s,
    finLength: P.finLength * t.finLength * s,
    finWidth: P.finWidth * t.finWidth * s,
    shoulderWidth: P.shoulderWidth * t.shoulderWidth,
    hipWidth: P.hipWidth * t.hipWidth,
    eyeSize: P.eyeSize * t.eyeSize,
    butt: P.butt * t.butt,
    waist: Math.max(0, P.waist * t.waistKeep + t.waistAdd),
    eyeHeight: P.eyeHeight + t.eyeHeightAdd,
  };
}

type Profile = readonly (readonly [number, number])[];

export interface FaceShape {
  eyeSize: number;
  eyeSpacing: number;
  eyeHeight: number;
  lashes: number;
  blush: number;
  mouthWidth: number;
}

/** A smooth bump centred at `c` with half-width about `w` (both 0..1 up the body). */
const bump = (u: number, c: number, w: number) => Math.exp(-(((u - c) / w) ** 2));

/**
 * The body's outline with the silhouette dials applied: shoulders broaden the upper
 * third, hips the lower third, the waist pinches between. The drawn profile is resampled
 * densely first so the bumps land smoothly wherever they fall, and the ends stay closed.
 */
function shapeBody(P: Proportions, bh: number, bw: number, bellyBottom: number, bellyBottom0: number): Profile {
  const curve = new THREE.SplineCurve(SKIN.body.map(([h, r]) => new THREE.Vector2(h, r)));
  const h0 = SKIN.body[0][0], h1 = SKIN.body[SKIN.body.length - 1][0];
  const n = 28;
  const out: [number, number][] = [];
  const p = new THREE.Vector2();
  for (let i = 0; i <= n; i++) {
    curve.getPoint(i / n, p);
    const u = (p.x - h0) / (h1 - h0);
    const ends = Math.sqrt(Math.max(0, Math.sin(Math.PI * u))); // fades the dials to 0 at the poles
    let r = Math.max(0, p.y);
    r += (P.hipWidth - 1) * BODY.bellyR * 0.6 * bump(u, 0.3, 0.2) * ends;
    r += (P.shoulderWidth - 1) * BODY.bellyR * 0.75 * bump(u, 0.78, 0.13) * ends;
    r *= 1 - P.waist * bump(u, 0.55, 0.13);
    if (i === 0 || i === n) r = 0;
    out.push([bellyBottom + (p.x - bellyBottom0) * bh, Math.max(0, r) * bw]);
  }
  return out;
}

export interface BodyDims {
  hipY: number; hipX: number;
  thighLen: number; thighR: number; shinLen: number; shinR: number;
  /** How far it kneels on all fours, 0..1 (a crawling baby: shins along the floor). */
  kneel: number;
  bellyY: number; bellyR: number; bellyLen: number;
  spineY: number; chestR: number; chestLen: number;
  neckY: number; headY: number; headR: number; headColliderR: number;
  /** Uniform scale of the head (for the face, and to keep a big head light). */
  headScale: number;
  /** Fin width multiplier (to keep wide fins light). */
  finWidthScale: number;
  shoulderX: number; shoulderY: number;
  upperArmLen: number; upperArmR: number; forearmLen: number; forearmR: number;
  /** Belly centre height when standing, for the hover. */
  hoverHeight: number;
  /** How far down the hover ray reaches from the belly centre. */
  rayLength: number;
  /** Total height, leg tips to top of head. */
  height: number;
  skin: { body: Profile; leg: Profile; arm: Profile };
  /** The butt: two cheek balls at (±x, y, z) of radius r, in the rest pose (r 0 = none). */
  cheeks: { x: number; y: number; z: number; r: number };
  /** Face features, in the drawn head's units (the face is scaled with the head). */
  face: FaceShape;
  /** Identifies this set of dimensions (for sharing skin geometry). */
  key: string;
}

/**
 * Dimensions for a look: by default the shared PROPORTIONS and TRAITS (what the sandbox
 * sliders edit); pass a recipe's to build a particular tenant.
 */
export function bodyDims(base: Proportions = PROPORTIONS, traits: Traits = TRAITS): BodyDims {
  const P = effectiveProportions(base, traits);
  const B = BODY;
  const bh = P.bodyHeight, bw = P.bodyWidth, hs = P.headSize;
  const lt = P.legThickness, fl = P.finLength, fw = P.finWidth;
  const crawl = traitEffects(traits).crawl;
  // A crawling baby kneels: its knee goes halfway up the leg, so the thigh is long enough
  // to kneel on and the shin folds back flat (a high knee leaves a stub of a thigh, and
  // the thick shin jams against it instead of folding). It grows back as they walk.
  const knee = KNEE === null ? null : THREE.MathUtils.lerp(KNEE, 0.5, crawl);
  const ll = P.legLength;
  const bellyBottom0 = B.bellyY - B.bellyLen / 2;
  const bellyR = B.bellyR * bw * (1 + 0.5 * (P.hipWidth - 1));
  const thighLen0 = knee === null ? B.thighLen * ll : (B.thighLen + B.shinLen) * ll * (1 - knee);
  const shinLen0 = knee === null ? B.shinLen * ll : (B.thighLen + B.shinLen) * ll * knee;
  // On all fours the belly is held just clear of the floor (see restHeight), so the
  // thigh must reach from the hip down to the floor for the legs to kneel in an L:
  // thigh down, shin back along the floor. A plump baby's short legs don't, so they grow
  // (the hips stay put: only the legs reach further). An imported model's shin grows
  // more again: it lies along the floor, so it doesn't lift the baby, and it reads as a
  // clear L rather than a lump under a short, chubby thigh.
  let legScale = 1;
  const cos = Math.cos(CRAWL.pitch);
  const clear = bellyR + Math.max(0.001, B.bellyLen * bh / 2 - bellyR) * cos + 0.004; // as restHeight's
  if (crawl > 0) {
    const bellyLen = B.bellyLen * bh;
    const hipBelowBelly = (bellyLen / 2 - (B.hipY - bellyBottom0) * bh) * cos;
    const need = (clear - hipBelowBelly - B.shinR * lt) / thighLen0;
    legScale = Math.max(1, THREE.MathUtils.lerp(1, need, crawl));
  }
  const shinScale = legScale * (1 + (KNEE === null ? 0 : 0.7) * crawl);

  // Vertical stack, from the leg tips up. Offsets are the drawing's, scaled.
  const hipY = B.hipY * ll;
  const bellyBottom = hipY - (B.hipY - bellyBottom0) * bh; // hips sit a little way up inside the belly
  const bellyLen = B.bellyLen * bh;
  const bellyY = bellyBottom + bellyLen / 2;
  const spineY = bellyBottom + (B.spineY - bellyBottom0) * bh;
  const neckY = spineY + (B.neckY - B.spineY) * bh;
  const shoulderY = spineY + (B.shoulderY - B.spineY) * bh;
  const headR = B.headR * hs;
  const headY = neckY + (B.headY - B.headR - B.neckY) * P.headFloat + headR;
  // On all fours the fins reach straight down from the shoulders to the floor. With the
  // belly held clear (a plump baby), the shoulders ride higher than short fins reach, so
  // they grow, like the legs, to plant on the floor.
  let finScale = 1;
  if (crawl > 0) {
    const kneelH = thighLen0 * legScale + B.shinR * lt + (bellyY - hipY) * cos;
    const shoulderH = Math.max(kneelH, clear) + (spineY - bellyY) * cos + (shoulderY - spineY) * Math.cos(CRAWL.pitch - CRAWL.chestArch);
    const need = (shoulderH - B.forearmR * fw) / ((B.upperArmLen + B.forearmLen) * fl);
    finScale = Math.max(1, THREE.MathUtils.lerp(1, need, crawl));
  }

  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  const dims: Omit<BodyDims, 'key'> = {
    // Wider hips set the legs further apart; wider shoulders the fins.
    hipY, hipX: (B.hipX + (P.hipWidth - 1) * 0.03) * bw,
    // The knee: as drawn, or moved up or down the leg (a shorter thigh and a longer
    // shin, or the other way round; the hip and the feet stay put).
    thighLen: thighLen0 * legScale, thighR: B.thighR * lt,
    shinLen: shinLen0 * shinScale, shinR: B.shinR * lt, kneel: crawl,
    bellyY, bellyR, bellyLen,
    spineY, chestR: B.chestR * bw * (1 + 0.5 * (P.shoulderWidth - 1)), chestLen: B.chestLen * bh,
    neckY, headY, headR, headColliderR: B.headColliderR * hs, headScale: hs,
    shoulderX: (B.shoulderX + (P.shoulderWidth - 1) * 0.04) * bw, shoulderY,
    upperArmLen: B.upperArmLen * fl * finScale, upperArmR: B.upperArmR * fw,
    forearmLen: B.forearmLen * fl * finScale, forearmR: B.forearmR * fw, finWidthScale: fw,
    hoverHeight: bellyY + 0.004,
    rayLength: bellyY + 0.25,
    height: headY + headR,
    skin: {
      // Body profile heights follow the belly/chest stack; radii the body width and silhouette.
      body: shapeBody(P, bh, bw, bellyBottom, bellyBottom0),
      leg: SKIN.leg.map(([h, r]) => [h * ll * legScale, r * lt] as const),
      arm: SKIN.arm.map(([h, r]) => [h * fl * finScale, r * fw] as const),
    },
    // Bigger butts are bigger balls set further back: they bulge out round and full.
    cheeks: P.butt > 0.01 ? {
      x: (0.36 + 0.08 * P.butt) * bellyR, y: hipY + 0.12 * bellyR,
      z: -(0.42 + 0.22 * P.butt) * bellyR, r: (0.38 + 0.28 * P.butt) * bellyR,
    } : { x: 0, y: 0, z: 0, r: 0 },
    face: {
      eyeSize: P.eyeSize, eyeSpacing: P.eyeSpacing, eyeHeight: P.eyeHeight,
      lashes: P.lashes, blush: P.blush, mouthWidth: P.mouthWidth,
    },
  };
  // Identifies the shape: the tuned proportions plus the traits.
  const key = [...Object.values(base), traits.age, traits.weight, traits.fitness, ...Object.values(CALIBRATION), KNEE ?? -1].map(r4).join(',');
  return { ...dims, key };
}
