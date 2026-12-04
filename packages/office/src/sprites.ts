/**
 * Original pixel art for the office, as plain data: every sprite is a `Bitmap` built from a text
 * grid or drawn with a few primitives. No DOM here, so the art is unit-tested and can be replaced
 * piece by piece (e.g. by generated sprites, Q-007) without touching the renderer.
 *
 * Grids use one character per pixel; `.` is transparent. Upper-case recolour targets (H hair,
 * S skin, T shirt, P trousers, F folder) are filled per agent or project.
 */
import { TILE, WALL_TILES, partitions, type Furniture, type Plan, type ZoneId } from './layout.js';
import { hash01, type SkyState } from './sky.js';

export type Bitmap = { w: number; h: number; px: number[] };
/** Transparent pixel. */
export const CLEAR = -1;

// ---------- primitives ----------

export function bitmap(w: number, h: number, fill = CLEAR): Bitmap {
  return { w, h, px: new Array<number>(w * h).fill(fill) };
}

export function setPx(b: Bitmap, x: number, y: number, c: number): void {
  if (x < 0 || y < 0 || x >= b.w || y >= b.h) return;
  b.px[y * b.w + x] = c;
}

export function getPx(b: Bitmap, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= b.w || y >= b.h) return CLEAR;
  return b.px[y * b.w + x] ?? CLEAR;
}

export function fillRect(b: Bitmap, x: number, y: number, w: number, h: number, c: number): void {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) setPx(b, i, j, c);
}

export function strokeRect(b: Bitmap, x: number, y: number, w: number, h: number, c: number): void {
  fillRect(b, x, y, w, 1, c);
  fillRect(b, x, y + h - 1, w, 1, c);
  fillRect(b, x, y, 1, h, c);
  fillRect(b, x + w - 1, y, 1, h, c);
}

/** Copy `src` onto `dst`, skipping transparent pixels. */
export function blit(dst: Bitmap, src: Bitmap, x: number, y: number): void {
  for (let j = 0; j < src.h; j++)
    for (let i = 0; i < src.w; i++) {
      const c = getPx(src, i, j);
      if (c !== CLEAR) setPx(dst, x + i, y + j, c);
    }
}

/** Multiply a colour's brightness (k < 1 darker, k > 1 lighter). */
export function shade(c: number, k: number): number {
  const ch = (s: number) => Math.max(0, Math.min(255, Math.round(((c >> s) & 0xff) * k)));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Mix two colours; t = 0 gives a, t = 1 gives b. */
export function mix(a: number, b: number, t: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 0xff) * (1 - t) + ((b >> s) & 0xff) * t) & 0xff;
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Small deterministic PRNG, so procedural art looks the same on every load. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

// ---------- grids ----------

/** Shared palette for grids. Recolour targets are overridden per sprite. */
export const PALETTE: Record<string, number> = {
  k: 0x2b2230, // outline
  e: 0x1b1b24, // eyes
  w: 0xf8f9fa,
  B: 0x25262b,
  g: 0x4a4f57,
  G: 0x868e96,
  q: 0xced4da,
  L: 0x4caf50,
  l: 0x2e7d32,
  O: 0xc0683f,
  o: 0x8f4a2c,
  R: 0xe03131,
  Y: 0xfcc419,
  b: 0x4dabf7,
  u: 0x74c0fc,
  U: 0xd0ebff,
  n: 0xf1ece0, // paper
  H: 0x3b2a20,
  S: 0xf1c27d,
  T: 0x1971c2,
  P: 0x3b3f5c,
  F: 0xf59f00,
};

export function fromGrid(rows: string[], overrides: Record<string, number> = {}): Bitmap {
  const w = rows[0]?.length ?? 0;
  const ragged = rows.findIndex((r) => r.length !== w);
  if (ragged >= 0) throw new Error(`grid row ${String(ragged)} is not ${String(w)} wide`);
  const b = bitmap(w, rows.length);
  const pal: Record<string, number> = { ...PALETTE, ...overrides };
  // Lower-case partners of recolour targets are automatic shades.
  for (const k of ['H', 'S', 'T', 'P', 'F']) {
    const base = pal[k];
    if (base !== undefined && !(k.toLowerCase() in overrides))
      pal[k.toLowerCase()] = shade(base, 0.72);
  }
  rows.forEach((row, y) => {
    Array.from(row).forEach((ch, x) => {
      if (ch === '.') return;
      const c = pal[ch];
      if (c === undefined) throw new Error(`unknown pixel "${ch}"`);
      setPx(b, x, y, c);
    });
  });
  return b;
}

// ---------- people ----------
//
// Chibi proportions: a 12-row head on a 12-row body, drawn in parts (head, torso, legs) so
// poses mix freely. Front and back views; walking west or east uses the front view. Eyes are
// two rows (`E` over `e`) so a blink can close them. Each agent's hair, skin and trousers come
// from its id; the shirt is the role colour.

export type HairStyle = 'short' | 'long' | 'bun' | 'spiky';
export type Pose =
  'stand' | 'walk' | 'type' | 'think' | 'sleep' | 'sit' | 'cheer' | 'hand' | 'drink';
export type Facing = 'front' | 'back';

const SHORT_LOWER = [
  '.kHSSSSSSSSSSHk.',
  '.kSSSESSSSESSSk.',
  '.kSSSeSSSSeSSSk.',
  '.kSrSSSSSSSSrSk.',
  '..kSSSSssSSSSk..',
  '...kkkkkkkkkk...',
];
const BACK_LOWER = [
  '.kHHHHHHHHHHHHk.',
  '.kSHHHHHHHHHHSk.',
  '.khHHHHHHHHHHhk.',
  '..khhhHHHHhhhk..',
  '...kkkkkkkkkk...',
];

const HEAD: Record<Facing, Record<HairStyle, string[]>> = {
  front: {
    short: [
      '.....kkkkkk.....',
      '...kkHHHHHHkk...',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHSSHHHSSSHHk.',
      ...SHORT_LOWER,
    ],
    spiky: [
      '...k..k..k..k...',
      '..kHkkHkkHkkHk..',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHSHHSSHHSSHHk.',
      ...SHORT_LOWER,
    ],
    bun: [
      '......kkkk......',
      '.....kHHHHk.....',
      '...kkkHHHHkkk...',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHSSSHHSSSHHk.',
      ...SHORT_LOWER,
    ],
    long: [
      '.....kkkkkk.....',
      '...kkHHHHHHkk...',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHSSHHSSHHHk.',
      '.kHHSSSSSSSSHHk.',
      '.kHSSESSSSESSHk.',
      '.kHSSeSSSSeSSHk.',
      '.kHrSSSSSSSSrHk.',
      '.kHHSSSssSSSHHk.',
      '.kHHkkkkkkkkHHk.',
    ],
  },
  back: {
    short: [
      '.....kkkkkk.....',
      '...kkHHHHHHkk...',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      ...BACK_LOWER,
    ],
    spiky: [
      '...k..k..k..k...',
      '..kHkkHkkHkkHk..',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      ...BACK_LOWER,
    ],
    bun: [
      '......kkkk......',
      '.....kHHHHk.....',
      '...kkkHHHHkkk...',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      ...BACK_LOWER,
    ],
    long: [
      '.....kkkkkk.....',
      '...kkHHHHHHkk...',
      '..kHHHHHHHHHHk..',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.kHHHHHHHHHHHHk.',
      '.khHHHHHHHHHHhk.',
      '.khHHHHHHHHHHhk.',
    ],
  },
};

/** Long hair falls over the shoulders (front) or down the back. Drawn over the torso. */
const HAIR_TAIL: Record<Facing, string[]> = {
  front: ['.kHk........kHk.', '.khk........khk.', '.kk..........kk.'],
  back: ['..khHHHHHHHHhk..', '...khhhhhhhhk...', '....kkkkkkkk....'],
};

type Torso = 'idle' | 'swing' | 'type1' | 'type2' | 'fold' | 'mug' | 'up1' | 'up2' | 'rest';

const TORSO: Record<Torso, string[]> = {
  idle: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTkTTTTTTTTkTk.',
    '.kTkTTTTTTTTkTk.',
    '.kSkTTTTTTTTkSk.',
  ],
  // Left hand swung forward, right hand back (mirror for the other step).
  swing: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTkTTTTTTTTkTk.',
    '.kSkTTTTTTTTkTk.',
    '.kkkTTTTTTTTkSk.',
  ],
  // Forearms reach in to the keyboard; one hand lifts on the second frame.
  type1: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTtTTTTTTTTtTk.',
    '.kTTtTTTTTTtTTk.',
    '.kTTSSkTTkSSTTk.',
  ],
  type2: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTtTTTTTTTTtTk.',
    '.kTTSSTTTTtTTTk.',
    '.kTTttkTTkSSTTk.',
  ],
  // Arms folded on the desk, for a nap.
  fold: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    'kTTTTTTTTTTTTTTk',
    'kSSttttttttttSSk',
    '.kkkkkkkkkkkkkk.',
  ],
  // Holding a mug in front (the mug is drawn on top).
  mug: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTkTTTTTTTTtTk.',
    '.kTkTTTTTTTtTTk.',
    '.kSkTTTTTTSSTTk.',
  ],
  // One arm up (the arm is drawn beside the head).
  up1: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTkTTTTTTTTTTk.',
    '.kTkTTTTTTTTTTk.',
    '.kSkTTTTTTTTTTk.',
  ],
  up2: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTTTTTTTTTTTTk.',
    '.kTTTTTTTTTTTTk.',
    '.kTTTTTTTTTTTTk.',
  ],
  // Hand to chin, thinking.
  rest: [
    '..kTTTTTTTTTTk..',
    '.kTTTTTTTTTTTTk.',
    '.kTkTTTTTTTtTTk.',
    '.kTkTTTTTTtTTTk.',
    '.kSkTTTTTTSSTTk.',
  ],
};

type Legs = 'stand' | 'step' | 'sit';

const LEGS: Record<Legs, string[]> = {
  stand: [
    '.kkkPPPPPPPPkkk.',
    '...kPPPPPPPPk...',
    '...kPPPkkPPPk...',
    '...kPPk..kPPk...',
    '...kPPk..kPPk...',
    '...kBBk..kBBk...',
    '...kkkk..kkkk...',
  ],
  // Left foot forward (longer), right foot lifted behind.
  step: [
    '.kkkPPPPPPPPkkk.',
    '...kPPPPPPPPk...',
    '...kPPPkkPPPk...',
    '...kPPk..kPPk...',
    '...kPPk..kBBk...',
    '...kBBk..kkkk...',
    '...kkkk.........',
  ],
  sit: [
    '.kkkPPPPPPPPkkk.',
    '..kPPPPPPPPPPk..',
    '..kPPPPkkPPPPk..',
    '..kBBBk..kBBBk..',
    '..kkkkk..kkkkk..',
  ],
};

export type Look = { hair: number; skin: number; shirt: number; pants: number; style: HairStyle };

const HAIR = [0x2b1d16, 0x4a2f1f, 0x8d5524, 0xd9a441, 0x1f1f1f, 0xb5651d, 0x9a9a9a, 0x6b2737];
const SKIN = [0xf6d2b0, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524];
const PANTS = [0x3b3f5c, 0x2f3542, 0x4b3b2f, 0x34495e, 0x5c4b6b];
const STYLES: HairStyle[] = ['short', 'long', 'bun', 'spiky', 'short', 'long'];

/** A stable look per agent id; the shirt is the role colour. */
export function lookFor(id: string, shirt: number): Look {
  const r = rng(hash(id));
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)] ?? (xs[0] as T);
  return { hair: pick(HAIR), skin: pick(SKIN), pants: pick(PANTS), style: pick(STYLES), shirt };
}

/** Person bitmaps are this size, feet centred on the bottom row. */
export const PERSON = { w: 20, h: 24 };
/** The figure is 16 wide; the margin leaves room for raised arms. */
const OX = 2;

export type PersonOptions = {
  pose?: Pose;
  /** Animation frame: walk 0–3, type 0–3; other poses ignore it. */
  frame?: number;
  facing?: Facing;
  /** Eyes shut (a blink). Sleeping always has them shut. */
  blink?: boolean;
  /** Seated (at a desk or on a sofa): sinks two rows, legs bent. */
  seated?: boolean;
  /** Carrying a mug of coffee. */
  carry?: boolean;
};

const mirror = (rows: string[]) => rows.map((r) => Array.from(r).reverse().join(''));

function paint(b: Bitmap, rows: string[], x0: number, y0: number, pal: Record<string, number>) {
  rows.forEach((row, y) => {
    Array.from(row).forEach((ch, x) => {
      if (ch === '.') return;
      const c = pal[ch];
      if (c === undefined) throw new Error(`unknown pixel "${ch}"`);
      setPx(b, x0 + x, y0 + y, c);
    });
  });
}

/** One arm raised beside the head, on the viewer's right (or left with `left`). */
function raisedArm(b: Bitmap, top: number, pal: Record<string, number>, left = false) {
  const k = pal.k ?? 0;
  const x = left ? OX - 1 : OX + 14;
  fillRect(b, x, top, 3, 12, k);
  fillRect(b, x + 1, top + 3, 1, 9, pal.T ?? 0);
  fillRect(b, x + 1, top + 1, 1, 2, pal.S ?? 0);
}

/** A 20×24 person, feet at the bottom centre. */
export function person(look: Look, opts: PersonOptions = {}): Bitmap {
  const pose = opts.pose ?? 'stand';
  const facing = pose === 'sleep' ? 'front' : (opts.facing ?? 'front');
  const frame = (((opts.frame ?? 0) % 4) + 4) % 4;
  const shut = pose === 'sleep' || opts.blink === true;
  const pal: Record<string, number> = {
    ...PALETTE,
    H: look.hair,
    h: shade(look.hair, 0.72),
    S: look.skin,
    s: shade(look.skin, 0.8),
    T: look.shirt,
    t: shade(look.shirt, 0.72),
    P: look.pants,
    p: shade(look.pants, 0.72),
    r: mix(look.skin, 0xe8590c, 0.28),
    E: shut ? look.skin : (PALETTE.e ?? 0),
    e: shut ? shade(look.skin, 0.6) : (PALETTE.e ?? 0),
  };
  const b = bitmap(PERSON.w, PERSON.h);
  const seated =
    opts.seated === true ||
    pose === 'type' ||
    pose === 'think' ||
    pose === 'sleep' ||
    pose === 'sit';
  // Seated figures sink 2 rows; a walking step dips a row as the foot lands.
  const bob = pose === 'walk' && frame % 2 === 0 ? 1 : 0;
  const headY = (seated ? 2 : 0) + bob;
  const torsoY = (seated ? 14 : 12) + bob;

  let torso: string[];
  let legs: string[];
  switch (pose) {
    case 'walk':
      torso = frame === 0 ? TORSO.swing : frame === 2 ? mirror(TORSO.swing) : TORSO.idle;
      legs = frame === 0 ? LEGS.step : frame === 2 ? mirror(LEGS.step) : LEGS.stand;
      break;
    case 'type':
      torso =
        frame === 0 || frame === 2 ? TORSO.type1 : frame === 1 ? TORSO.type2 : mirror(TORSO.type2);
      legs = LEGS.sit;
      break;
    case 'think':
      torso = TORSO.rest;
      legs = LEGS.sit;
      break;
    case 'sleep':
      torso = TORSO.fold;
      legs = LEGS.sit;
      break;
    case 'sit':
      torso = TORSO.idle;
      legs = LEGS.sit;
      break;
    case 'drink':
      torso = TORSO.mug;
      legs = LEGS.stand;
      break;
    case 'hand':
      torso = TORSO.up1;
      legs = LEGS.stand;
      break;
    case 'cheer':
      torso = TORSO.up2;
      legs = LEGS.stand;
      break;
    case 'stand':
      torso = TORSO.idle;
      legs = LEGS.stand;
      break;
  }
  if (seated) legs = LEGS.sit;

  const legsY = PERSON.h - legs.length;
  paint(b, legs, OX, legsY, pal);
  paint(b, torso, OX, torsoY, pal);
  if (pose === 'sleep') {
    // Head down on folded arms.
    paint(b, HEAD.front[look.style], OX, 6, pal);
  } else {
    paint(b, HEAD[facing][look.style], OX, headY, pal);
    if (look.style === 'long') paint(b, HAIR_TAIL[facing], OX, headY + 12, pal);
  }
  if (pose === 'hand') raisedArm(b, headY + 1, pal);
  if (pose === 'cheer') {
    const lift = frame % 2;
    raisedArm(b, headY + lift, pal);
    raisedArm(b, headY + 1 - lift, pal, true);
  }
  if (pose === 'drink' || (opts.carry === true && pose !== 'sleep' && pose !== 'type')) {
    mugAt(b, OX + 10, torsoY + 1);
  }
  return b;
}

/** A coffee mug on its own (5×4, with the handle), for a desk. */
export function mug(): Bitmap {
  const b = bitmap(5, 4);
  mugAt(b, 0, 0);
  return b;
}

/** A 4×4 coffee mug with its handle, top-left at (x, y). */
function mugAt(b: Bitmap, x: number, y: number) {
  const k = PALETTE.k ?? 0;
  strokeRect(b, x, y, 4, 4, k);
  fillRect(b, x + 1, y + 1, 2, 2, 0xf8f9fa);
  setPx(b, x + 1, y + 1, 0x6f4e37);
  setPx(b, x + 2, y + 1, 0x6f4e37);
  setPx(b, x + 4, y + 1, k);
  setPx(b, x + 4, y + 2, k);
}

// ---------- furniture ----------

export function desk(w = 24, h = 14, wood = 0xb07d4f): Bitmap {
  const b = bitmap(w, h);
  const k = PALETTE.k ?? 0;
  fillRect(b, 0, 0, w, 6, wood);
  fillRect(b, 1, 1, w - 2, 1, shade(wood, 1.15));
  fillRect(b, 0, 6, w, 1, shade(wood, 0.62));
  // Front: two pedestals with knee space between.
  const front = shade(wood, 0.78);
  fillRect(b, 1, 7, 8, h - 8, front);
  fillRect(b, w - 9, 7, 8, h - 8, front);
  fillRect(b, 9, 7, w - 18, h - 9, shade(wood, 0.45));
  for (const x of [1, w - 9]) {
    strokeRect(b, x + 1, 8, 6, 3, shade(wood, 0.6));
    setPx(b, x + 4, 9, 0xd4af37);
  }
  strokeRect(b, 0, 0, w, h, k);
  return b;
}

export function monitorBack(): Bitmap {
  return fromGrid([
    'kkkkkkkkkkkk',
    'kgggggggggGk',
    'kggggggggggk',
    'kggggggggggk',
    'kggggggggggk',
    'kkkkkkkkkkkk',
    '....kggk....',
    '...kkkkkk...',
  ]);
}

export function chair(): Bitmap {
  return fromGrid(
    [
      '..kkkkkkkkkk..',
      '.kCCCCCCCCCCk.',
      'kCcCCCCCCCCcCk',
      'kCcCCCCCCCCcCk',
      'kCcCCCCCCCCcCk',
      'kCcCCCCCCCCcCk',
      'kCcCCCCCCCCcCk',
      'kCcCCCCCCCCcCk',
      'kCccccccccccCk',
      '.kkkkkkkkkkkk.',
    ],
    { C: 0x4b5263, c: 0x3a3f4d },
  );
}

export function plant(): Bitmap {
  return fromGrid([
    '....lL....',
    '..lL.LLl..',
    '.lLLlLLLl.',
    'lLLlLLlLLl',
    'lLLLLlLLLl',
    '.lLlLLLLl.',
    '..lLLlLl..',
    '...lLLl...',
    '..kkkkkk..',
    '.kOOOOOOk.',
    '.kOooooOk.',
    '..kOOOOk..',
    '..kkkkkk..',
  ]);
}

export function coffeeMachine(): Bitmap {
  return fromGrid([
    'kkkkkkkkkk',
    'kggggggggk',
    'kgBBBBBBgk',
    'kgBRBBYBgk',
    'kgBBBBBBgk',
    'kggggggggk',
    'kgBBkkBBgk',
    'kgBBwwBBgk',
    'kgBBwwBBgk',
    'kggggggggk',
    'kGGGGGGGGk',
    'kkkkkkkkkk',
  ]);
}

export function waterCooler(): Bitmap {
  return fromGrid([
    '..kkkk..',
    '.kuuuuk.',
    'kuUuuuuk',
    'kuUuuuuk',
    'kuuuuuuk',
    '.kuuuuk.',
    '..kkkk..',
    '.kqqqqk.',
    'kqqqqqqk',
    'kqRqqbqk',
    'kqqqqqqk',
    'kqqqqqqk',
    'kqqqqqqk',
    'kGGGGGGk',
    'kkkkkkkk',
  ]);
}

export function folder(color: number, paused = false): Bitmap {
  const b = fromGrid(
    ['kkkk.....', 'kFFFkkkkk', 'kFFFFFFFk', 'kFnnnnnFk', 'kFFFFFFFk', 'kfffffffk', 'kkkkkkkkk'],
    { F: paused ? 0xadb5bd : color },
  );
  if (paused) {
    fillRect(b, 3, 2, 1, 3, PALETTE.k ?? 0);
    fillRect(b, 5, 2, 1, 3, PALETTE.k ?? 0);
  }
  return b;
}

export function sofa(w = 36, color = 0x3f7c8c): Bitmap {
  const h = 16;
  const b = bitmap(w, h);
  const dark = shade(color, 0.7);
  const light = shade(color, 1.15);
  fillRect(b, 0, 0, w, 7, dark); // back
  fillRect(b, 2, 1, w - 4, 1, color);
  fillRect(b, 0, 4, 5, h - 5, color); // arms
  fillRect(b, w - 5, 4, 5, h - 5, color);
  fillRect(b, 5, 7, w - 10, 6, light); // seat cushions
  for (let x = 5 + Math.floor((w - 10) / 2); x < w - 5; x += w) fillRect(b, x, 7, 1, 6, dark);
  fillRect(b, 0, 13, w, 3, shade(color, 0.5)); // base
  strokeRect(b, 0, 0, w, h, PALETTE.k ?? 0);
  return b;
}

/** Sofa covers, picked by a furniture variant. */
export const SOFA_COLORS = [0x3f7c8c, 0x8c5a3f, 0x5c7a3a, 0x6b4c8c] as const;

/** A floor lamp with a warm shade. */
export function floorLamp(): Bitmap {
  return fromGrid([
    '..kkkk..',
    '.kYYYYk.',
    '.kYnnYk.',
    'kYYnnYYk',
    'kYYYYYYk',
    'kkkkkkkk',
    '...kk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '...gk...',
    '..kggk..',
    '.kggggk.',
    '.kkkkkk.',
  ]);
}

/** A grey filing cabinet with three drawers. */
export function cabinet(): Bitmap {
  return fromGrid(
    [
      'kkkkkkkkkkkk',
      'kccccccccccK',
      'kcqqqqqqqqcK',
      'kcqqqkkqqqcK',
      'kcqqqqqqqqcK',
      'kccccccccccK',
      'kcqqqqqqqqcK',
      'kcqqqkkqqqcK',
      'kcqqqqqqqqcK',
      'kccccccccccK',
      'kcqqqqqqqqcK',
      'kcqqqkkqqqcK',
      'kcqqqqqqqqcK',
      'kccccccccccK',
      'kccccccccccK',
      'kGGGGGGGGGGk',
      'kGGGGGGGGGGk',
      'kkkkkkkkkkkk',
    ],
    { c: 0x9aa5b1, q: 0xb9c3cc, K: 0x5c6670 },
  );
}

const K = PALETTE.k ?? 0;

/** A TV on a low cabinet, switched off, with a console underneath. */
export function tvStand(): Bitmap {
  const b = bitmap(30, 22);
  fillRect(b, 2, 0, 26, 15, K);
  blit(b, screenOff(), TV_SCREEN.x, TV_SCREEN.y);
  fillRect(b, 13, 15, 4, 1, 0x4a4f57); // neck
  fillRect(b, 0, 16, 30, 6, 0x6b4a2f); // cabinet
  strokeRect(b, 0, 16, 30, 6, K);
  fillRect(b, 15, 17, 1, 4, K);
  fillRect(b, 3, 17, 8, 3, 0xdee2e6); // console
  setPx(b, 4, 18, 0x51cf66);
  setPx(b, 22, 19, 0xfcc419);
  return b;
}

/** Where the screen sits in `tvStand`, and its size. */
export const TV_SCREEN = { x: 4, y: 2, w: 22, h: 11 } as const;
/** A TV screen that is off: dark glass with a faint glare in the corner. */
export function screenOff(): Bitmap {
  const { w, h } = TV_SCREEN;
  const b = bitmap(w, h, 0x1c2127);
  fillRect(b, 0, h - 3, w, 3, 0x161a1f);
  for (let i = 0; i < 4; i++) setPx(b, 2 + i, 4 - i, 0x3a424c);
  setPx(b, 2, 2, 0x3a424c);
  return b;
}

/** Frames in the game on the TVs: one loop, played at `GAME_FPS`. */
export const GAME_FRAMES = 16;
export const GAME_FPS = 8;

/**
 * A frame of the side-scrolling game on the TVs: a little runner in a cap hops over a slime
 * and grabs a star, while the hills and clouds scroll past. Loops every `GAME_FRAMES`.
 */
export function gameScreen(frame: number): Bitmap {
  const { w, h } = TV_SCREEN;
  const f = ((frame % GAME_FRAMES) + GAME_FRAMES) % GAME_FRAMES;
  const b = bitmap(w, h, 0x4c6ef5);
  const wrap = (x: number, span: number) => ((x % span) + span) % span;
  // Sky fading to the horizon, a cloud drifting slowly.
  fillRect(b, 0, 5, w, 3, 0x5c7cfa);
  const cloud = wrap(18 - Math.floor(f / 2), w + 6) - 3;
  fillRect(b, cloud, 1, 4, 1, 0xf8f9fa);
  fillRect(b, cloud + 1, 0, 2, 1, 0xf8f9fa);
  // Hills scroll at half speed, the ground at full speed.
  for (const x0 of [3, 14]) {
    const x = wrap(x0 - Math.floor(f / 2), w + 6) - 3;
    fillRect(b, x, 7, 5, 1, 0x2f9e44);
    fillRect(b, x + 1, 6, 3, 1, 0x2f9e44);
  }
  fillRect(b, 0, 8, w, 3, 0x37b24d);
  for (let x = 0; x < w; x++) if (wrap(x + f, 4) === 0) setPx(b, x, 9, 0x2b8a3e);
  fillRect(b, 0, 10, w, 1, 0x8d5524);
  // The slime slides in from the right; the runner jumps it on frames 8–13.
  const slime = w - 1 - Math.round(f * 1.4);
  if (slime > -3) {
    fillRect(b, slime, 7, 3, 1, 0x9c36b5);
    setPx(b, slime + 1, 6, 0x9c36b5);
    setPx(b, slime + 1, 7, K);
  }
  const hop = [0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 4, 4, 3, 2, 0, 0][f] ?? 0;
  const px = 4;
  const top = 5 - hop;
  fillRect(b, px, top, 2, 1, 0x1098ad); // cap
  fillRect(b, px, top + 1, 2, 1, 0xf1c27d); // face
  fillRect(b, px, top + 2, 2, 1, 0xf76707); // shirt
  // Legs: running, or tucked in the air.
  if (hop > 0) fillRect(b, px, top + 3, 2, 1, 0x343a40);
  else setPx(b, px + (f % 2), top + 3, 0x343a40);
  // A star floats over the slime's path until the runner grabs it at the top of the jump.
  const star = Math.round(px + 1 + (10 - f) * 1.4);
  if (f < 10) {
    setPx(b, star, 2, 0xfcc419);
    setPx(b, star - 1, 3, 0xfcc419);
    setPx(b, star + 1, 3, 0xfcc419);
    setPx(b, star, 3, 0xffe066);
  }
  // The score ticks up once it's caught.
  const score = f >= 10 ? 1 : 0;
  for (let i = 0; i <= score; i++) setPx(b, w - 2 - i * 2, 0, 0xffe066);
  return b;
}

const ARCADE = [0x5f3dc4, 0xc92a2a, 0x1971c2] as const;

/** An arcade cabinet. */
export function arcadeCabinet(variant = 0): Bitmap {
  const body = ARCADE[variant % ARCADE.length] ?? 0x5f3dc4;
  const b = bitmap(14, 28, body);
  fillRect(b, 1, 1, 12, 4, 0xfcc419); // marquee
  fillRect(b, 3, 2, 8, 1, shade(body, 0.6));
  fillRect(b, 2, 6, 10, 8, 0x111418); // screen
  for (const [x, y, c] of [
    [4, 8, 0xff6b6b],
    [8, 9, 0x51cf66],
    [6, 11, 0xfcc419],
    [9, 7, 0x74c0fc],
  ] as const)
    fillRect(b, x, y, 2, 1, c);
  fillRect(b, 1, 15, 12, 3, shade(body, 1.3)); // controls
  setPx(b, 4, 15, 0xe03131);
  setPx(b, 4, 16, 0x4a4f57);
  setPx(b, 8, 16, 0x4dabf7);
  setPx(b, 10, 16, 0xfcc419);
  fillRect(b, 6, 21, 2, 2, 0xf59f00); // coin slot
  fillRect(b, 1, 25, 12, 2, shade(body, 0.55));
  strokeRect(b, 0, 0, 14, 28, K);
  return b;
}

/** A foosball table, rods sticking out either side. */
export function foosballTable(): Bitmap {
  const b = bitmap(32, 18);
  fillRect(b, 2, 0, 28, 12, 0x7a4b2a);
  strokeRect(b, 2, 0, 28, 12, K);
  fillRect(b, 4, 2, 24, 8, 0x2f9e44);
  fillRect(b, 15, 2, 2, 8, 0xd3f9d8);
  fillRect(b, 4, 5, 2, 2, 0xd3f9d8);
  fillRect(b, 26, 5, 2, 2, 0xd3f9d8);
  for (const [i, y] of [3, 5, 7, 9].entries()) {
    fillRect(b, 0, y, 32, 1, 0xadb5bd);
    for (let x = 7 + (i % 2) * 3; x < 27; x += 6) setPx(b, x, y, i < 2 ? 0xe03131 : 0x1c7ed6);
  }
  fillRect(b, 4, 12, 2, 6, 0x4a2f1b);
  fillRect(b, 26, 12, 2, 6, 0x4a2f1b);
  fillRect(b, 6, 15, 20, 1, 0x4a2f1b);
  return b;
}

/** A ping-pong table with its net and a paddle. */
export function pingPongTable(): Bitmap {
  const b = bitmap(40, 22);
  fillRect(b, 0, 0, 40, 13, 0x1c7ed6);
  strokeRect(b, 0, 0, 40, 13, 0xf8f9fa);
  fillRect(b, 1, 6, 38, 1, 0xf8f9fa);
  fillRect(b, 19, 0, 2, 13, 0x343a40); // net
  fillRect(b, 19, 0, 2, 1, 0xf8f9fa);
  fillRect(b, 0, 13, 40, 2, 0x1864ab);
  fillRect(b, 7, 3, 3, 2, 0xe03131); // paddle
  setPx(b, 10, 5, 0x8a5a3b);
  setPx(b, 29, 9, 0xf8f9fa); // ball
  fillRect(b, 3, 15, 2, 7, 0x495057);
  fillRect(b, 35, 15, 2, 7, 0x495057);
  fillRect(b, 17, 15, 6, 5, 0x495057);
  return b;
}

const BEANBAGS = [0xe8590c, 0x7048e8, 0x2f9e44, 0xe64980] as const;

/** A slouchy beanbag. */
export function beanbag(variant = 0): Bitmap {
  const c = BEANBAGS[variant % BEANBAGS.length] ?? 0xe8590c;
  const b = bitmap(14, 10);
  const rows: [number, number][] = [
    [4, 6],
    [2, 10],
    [1, 12],
    [1, 12],
    [0, 14],
    [0, 14],
    [0, 14],
    [0, 14],
    [1, 12],
    [2, 10],
  ];
  for (const [y, [x, w]] of rows.entries()) {
    fillRect(b, x, y, w, 1, y < 4 ? shade(c, 1.2) : y > 7 ? shade(c, 0.7) : c);
    setPx(b, x, y, K);
    setPx(b, x + w - 1, y, K);
  }
  fillRect(b, 4, 0, 6, 1, K);
  fillRect(b, 2, 9, 10, 1, K);
  fillRect(b, 4, 3, 6, 1, shade(c, 0.8)); // the dent
  return b;
}

/** A drinks machine. */
export function vendingMachine(): Bitmap {
  const b = bitmap(16, 28, 0xc92a2a);
  fillRect(b, 2, 2, 9, 18, 0x1f2933);
  const cans = [0xfcc419, 0x51cf66, 0x4dabf7, 0xf8f9fa];
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 3; col++)
      fillRect(b, 3 + col * 3, 3 + row * 4, 2, 3, cans[(row + col) % cans.length] ?? 0xffffff);
  for (let y = 3; y < 10; y += 2) fillRect(b, 12, y, 2, 1, 0xdee2e6); // keypad
  fillRect(b, 12, 12, 2, 2, 0xf59f00); // coin slot
  fillRect(b, 2, 22, 9, 3, 0x111418); // tray
  fillRect(b, 3, 25, 10, 1, 0xf8f9fa);
  strokeRect(b, 0, 0, 16, 28, K);
  return b;
}

/** A fish tank on a cabinet. */
export function aquarium(): Bitmap {
  const b = bitmap(30, 22);
  fillRect(b, 0, 0, 30, 14, K);
  fillRect(b, 1, 1, 28, 12, 0x4dabf7);
  fillRect(b, 1, 1, 28, 2, 0x99e9f2);
  fillRect(b, 1, 11, 28, 2, 0xe9c46a);
  fillRect(b, 4, 6, 1, 5, 0x2f9e44);
  fillRect(b, 5, 8, 1, 3, 0x37b24d);
  fillRect(b, 24, 7, 1, 4, 0x2f9e44);
  fillRect(b, 25, 5, 1, 6, 0x37b24d);
  fillRect(b, 10, 5, 3, 2, 0xff922b); // fish
  setPx(b, 9, 5, 0xff922b);
  setPx(b, 9, 6, 0xff922b);
  setPx(b, 12, 5, K);
  fillRect(b, 18, 8, 2, 1, 0xfcc419);
  setPx(b, 17, 8, 0xfcc419);
  setPx(b, 21, 3, 0xf8f9fa); // bubbles
  setPx(b, 22, 1, 0xf8f9fa);
  fillRect(b, 1, 14, 28, 8, 0x5c3d2e);
  strokeRect(b, 1, 14, 28, 8, K);
  fillRect(b, 15, 15, 1, 6, K);
  return b;
}

const ARMCHAIRS = [0x8c5a3f, 0x3f7c8c, 0x6b4c8c] as const;

/** A single armchair. */
export function armchair(variant = 0): Bitmap {
  return sofa(16, ARMCHAIRS[variant % ARMCHAIRS.length]);
}

/** A little round table with a cup on it. */
export function sideTable(): Bitmap {
  const b = bitmap(10, 12);
  fillRect(b, 1, 3, 8, 3, 0xc8a27a);
  fillRect(b, 2, 2, 6, 1, 0xc8a27a);
  strokeRect(b, 1, 2, 8, 4, K);
  fillRect(b, 4, 0, 2, 2, 0xe03131); // a cup
  fillRect(b, 4, 6, 2, 5, 0x5c3d2e);
  fillRect(b, 2, 11, 6, 1, 0x5c3d2e);
  return b;
}

/** A coat stand with a coat and a scarf on it. */
export function coatRack(): Bitmap {
  const b = bitmap(10, 24);
  fillRect(b, 4, 2, 2, 20, 0x6b4a2f);
  fillRect(b, 1, 2, 8, 1, 0x6b4a2f);
  setPx(b, 1, 3, 0x6b4a2f);
  setPx(b, 8, 3, 0x6b4a2f);
  fillRect(b, 0, 4, 4, 9, 0x364fc7); // coat
  fillRect(b, 1, 13, 2, 1, 0x364fc7);
  fillRect(b, 6, 4, 3, 6, 0xe03131); // scarf
  setPx(b, 7, 10, 0xe03131);
  fillRect(b, 2, 22, 6, 2, 0x4a2f1b);
  return b;
}

/** A glass case of trophies. */
export function trophyCase(): Bitmap {
  const b = bitmap(18, 26, 0x6b4a2f);
  fillRect(b, 2, 2, 14, 19, 0xc5f6fa);
  fillRect(b, 2, 9, 14, 1, 0x6b4a2f);
  fillRect(b, 2, 15, 14, 1, 0x6b4a2f);
  const cup = (x: number, y: number, c: number) => {
    fillRect(b, x, y, 3, 2, c);
    setPx(b, x + 1, y + 2, c);
    fillRect(b, x, y + 3, 3, 1, c);
  };
  cup(4, 4, 0xfcc419);
  cup(11, 4, 0xadb5bd);
  cup(7, 11, 0xfcc419);
  fillRect(b, 4, 17, 2, 3, 0xe67700); // medals
  fillRect(b, 11, 17, 2, 3, 0xfcc419);
  fillRect(b, 2, 22, 14, 3, shade(0x6b4a2f, 0.75));
  strokeRect(b, 0, 0, 18, 26, K);
  return b;
}

/** Rug colours, picked by a furniture variant. */
export const RUG_COLORS = [0x5f3dc4, 0x2b8a3e, 0xc2255c, 0x1864ab] as const;

export function bookshelf(seed = 1): Bitmap {
  const w = 18;
  const h = 26;
  const b = bitmap(w, h);
  const wood = 0x8a5a3b;
  fillRect(b, 0, 0, w, h, wood);
  const r = rng(seed);
  const books = [0xc92a2a, 0x2b8a3e, 0x1864ab, 0xe67700, 0x5f3dc4, 0xf1ece0, 0x0b7285];
  for (const shelfY of [2, 10, 18]) {
    fillRect(b, 2, shelfY, w - 4, 6, shade(wood, 0.45));
    let x = 2;
    while (x < w - 3) {
      const bw = 1 + Math.floor(r() * 2);
      const bh = 3 + Math.floor(r() * 3);
      fillRect(b, x, shelfY + 6 - bh, bw, bh, books[Math.floor(r() * books.length)] ?? 0xffffff);
      x += bw + (r() < 0.2 ? 1 : 0);
    }
    fillRect(b, 1, shelfY + 6, w - 2, 1, shade(wood, 1.2));
  }
  strokeRect(b, 0, 0, w, h, PALETTE.k ?? 0);
  return b;
}

export function serverRack(): Bitmap {
  const w = 14;
  const h = 28;
  const b = bitmap(w, h);
  fillRect(b, 0, 0, w, h, 0x2f3238);
  for (let y = 2; y < h - 3; y += 4) {
    fillRect(b, 2, y, w - 4, 3, 0x41454d);
    fillRect(b, 3, y + 1, 5, 1, 0x1d1f23);
  }
  fillRect(b, 0, h - 2, w, 2, 0x1d1f23);
  strokeRect(b, 0, 0, w, h, PALETTE.k ?? 0);
  return b;
}

/** Where the blinking lights go on a server rack (renderer animates them). */
export const RACK_LEDS = [0, 1, 2, 3, 4, 5].map((i) => ({ x: 10, y: 3 + i * 4 }));

export function whiteboard(seed = 2): Bitmap {
  const w = 30;
  const h = 18;
  const b = bitmap(w, h);
  fillRect(b, 0, 0, w, h, 0xadb5bd);
  fillRect(b, 1, 1, w - 2, h - 4, 0xffffff);
  const r = rng(seed);
  const inks = [0x1c7ed6, 0xe03131, 0x2f9e44, 0x343a40];
  for (let line = 0; line < 4; line++) {
    const y = 3 + line * 3;
    const ink = inks[line % inks.length] ?? 0;
    let x = 3;
    while (x < w - 4) {
      const len = 2 + Math.floor(r() * 5);
      fillRect(b, x, y, Math.min(len, w - 4 - x), 1, ink);
      x += len + 1 + Math.floor(r() * 2);
    }
  }
  fillRect(b, 4, h - 3, w - 8, 1, 0x868e96); // tray
  setPx(b, 8, h - 4, 0xe03131);
  setPx(b, 10, h - 4, 0x1c7ed6);
  strokeRect(b, 0, 0, w, h - 2, PALETTE.k ?? 0);
  return b;
}

/** A blueprint poster for the architecture room's wall. */
export function blueprint(): Bitmap {
  const w = 26;
  const h = 20;
  const b = bitmap(w, h, 0x1c64b5);
  const line = 0xd0ebff;
  strokeRect(b, 3, 3, 12, 8, line); // a floor plan
  fillRect(b, 9, 3, 1, 8, line);
  fillRect(b, 3, 7, 6, 1, line);
  strokeRect(b, 17, 3, 6, 5, line); // a box diagram
  fillRect(b, 15, 5, 2, 1, line);
  for (let x = 3; x < w - 3; x += 3) setPx(b, x, 15, line);
  fillRect(b, 3, 17, 10, 1, line);
  strokeRect(b, 0, 0, w, h, PALETTE.k ?? 0);
  setPx(b, 1, 1, 0xe03131);
  setPx(b, w - 2, 1, 0xe03131);
  return b;
}

/** A metal bench with test gadgets (QA lab). */
export function testBench(): Bitmap {
  const b = desk(30, 12, 0x9aa5b1);
  fillRect(b, 3, 0, 8, 5, 0x343a40); // oscilloscope
  fillRect(b, 4, 1, 6, 3, 0x2b8a3e);
  fillRect(b, 5, 2, 4, 1, 0x8ce99a);
  fillRect(b, 14, 2, 4, 3, 0xe9ecef); // phones on test
  fillRect(b, 19, 2, 4, 3, 0xe9ecef);
  fillRect(b, 15, 3, 2, 1, 0x4dabf7);
  fillRect(b, 20, 3, 2, 1, 0x4dabf7);
  return b;
}

export function fridge(): Bitmap {
  const w = 14;
  const h = 24;
  const b = bitmap(w, h);
  fillRect(b, 0, 0, w, h, 0xe9ecef);
  fillRect(b, 1, 8, w - 2, 1, 0xadb5bd);
  fillRect(b, w - 3, 3, 1, 3, 0x868e96);
  fillRect(b, w - 3, 11, 1, 5, 0x868e96);
  fillRect(b, 3, 2, 3, 2, 0xffd43b); // a note
  strokeRect(b, 0, 0, w, h, PALETTE.k ?? 0);
  return b;
}

export function rug(w: number, h: number, color: number): Bitmap {
  const b = bitmap(w, h, color);
  strokeRect(b, 1, 1, w - 2, h - 2, shade(color, 1.35));
  strokeRect(b, 3, 3, w - 6, h - 6, shade(color, 0.7));
  return b;
}

/** A wall clock showing the time. */
export function clockFace(hours: number, minutes: number): Bitmap {
  const s = 15;
  const b = bitmap(s, s);
  const c = (s - 1) / 2;
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const d = Math.hypot(x - c, y - c);
      if (d <= c + 0.3) setPx(b, x, y, d > c - 1.2 ? 0x2b2230 : 0xf8f9fa);
    }
  for (let i = 0; i < 12; i += 3) {
    const a = (i / 12) * Math.PI * 2;
    setPx(
      b,
      Math.round(c + Math.sin(a) * (c - 2)),
      Math.round(c - Math.cos(a) * (c - 2)),
      0x868e96,
    );
  }
  const hand = (frac: number, len: number, color: number) => {
    const a = frac * Math.PI * 2;
    for (let t = 0; t <= len; t += 0.5)
      setPx(b, Math.round(c + Math.sin(a) * t), Math.round(c - Math.cos(a) * t), color);
  };
  hand(((hours % 12) + minutes / 60) / 12, c - 3.5, 0x2b2230);
  hand(minutes / 60, c - 1.8, 0xc92a2a);
  return b;
}

export function corkBoard(w: number, h: number): Bitmap {
  const b = bitmap(w, h, 0xc8955c);
  const r = rng(7);
  for (let i = 0; i < (w * h) / 6; i++)
    setPx(b, Math.floor(r() * w), Math.floor(r() * h), shade(0xc8955c, 0.85));
  strokeRect(b, 0, 0, w, h, 0x7a4f2c);
  return b;
}

export function tvFrame(w: number, h: number, screen: number): Bitmap {
  const b = bitmap(w, h, 0x1d1f23);
  fillRect(b, 2, 2, w - 4, h - 4, screen);
  strokeRect(b, 0, 0, w, h, PALETTE.k ?? 0);
  return b;
}

// ---------- pixel font (3×5) ----------

const GLYPHS: Record<string, string> = {
  A: '.#. #.# ### #.# #.#',
  B: '##. #.# ##. #.# ##.',
  C: '.## #.. #.. #.. .##',
  D: '##. #.# #.# #.# ##.',
  E: '### #.. ##. #.. ###',
  F: '### #.. ##. #.. #..',
  G: '.## #.. #.# #.# .##',
  H: '#.# #.# ### #.# #.#',
  I: '### .#. .#. .#. ###',
  J: '..# ..# ..# #.# .#.',
  K: '#.# #.# ##. #.# #.#',
  L: '#.. #.. #.. #.. ###',
  M: '#.# ### ### #.# #.#',
  N: '##. #.# #.# #.# #.#',
  O: '.#. #.# #.# #.# .#.',
  P: '##. #.# ##. #.. #..',
  Q: '.#. #.# #.# ##. .##',
  R: '##. #.# ##. #.# #.#',
  S: '.## #.. .#. ..# ##.',
  T: '### .#. .#. .#. .#.',
  U: '#.# #.# #.# #.# ###',
  V: '#.# #.# #.# #.# .#.',
  W: '#.# #.# ### ### #.#',
  X: '#.# #.# .#. #.# #.#',
  Y: '#.# #.# .#. .#. .#.',
  Z: '### ..# .#. #.. ###',
  '0': '### #.# #.# #.# ###',
  '1': '.#. ##. .#. .#. ###',
  '2': '##. ..# .#. #.. ###',
  '3': '##. ..# .#. ..# ##.',
  '4': '#.# #.# ### ..# ..#',
  '5': '### #.. ##. ..# ##.',
  '6': '.## #.. ### #.# ###',
  '7': '### ..# .#. .#. .#.',
  '8': '### #.# ### #.# ###',
  '9': '### #.# ### ..# ##.',
  ' ': '... ... ... ... ...',
  '.': '... ... ... ... .#.',
  ',': '... ... ... .#. #..',
  ':': '... .#. ... .#. ...',
  '-': '... ... ### ... ...',
  _: '... ... ... ... ###',
  '/': '..# ..# .#. #.. #..',
  '(': '.#. #.. #.. #.. .#.',
  ')': '.#. ..# ..# ..# .#.',
  '!': '.#. .#. .#. ... .#.',
  '?': '##. ..# .#. ... .#.',
  '%': '#.# ..# .#. #.. #.#',
  "'": '.#. .#. ... ... ...',
  '"': '#.# #.# ... ... ...',
  '+': '... .#. ### .#. ...',
  '>': '#.. .#. ..# .#. #..',
  '<': '..# .#. #.. .#. ..#',
  '#': '#.# ### #.# ### #.#',
  '*': '#.# .#. #.# ... ...',
  '=': '... ### ... ### ...',
  '&': '.#. #.# .#. #.# .##',
  '@': '.#. #.# #.# #.. .##',
  '[': '##. #.. #.. #.. ##.',
  ']': '.## ..# ..# ..# .##',
  '|': '.#. .#. .#. .#. .#.',
};

/** Glyph rows for one character (unknown characters show as `?`). */
export function glyph(ch: string): string[] {
  const g = GLYPHS[ch.toUpperCase()] ?? GLYPHS['?'] ?? '';
  return g.split(' ');
}

const REPLACE: [RegExp, string][] = [
  [/…/g, '...'],
  [/[★☆]/g, '*'],
  [/[·•]/g, '-'],
  [/[^\x20-\x7e\n]/g, ''],
];

export function cleanText(s: string): string {
  return REPLACE.reduce((acc, [re, to]) => acc.replace(re, to), s);
}

export const FONT = { w: 3, h: 5, advance: 4, line: 6 };

export function textWidth(s: string): number {
  const t = cleanText(s);
  return t.length === 0 ? 0 : t.length * FONT.advance - 1;
}

/** Draw text into a bitmap at (x, y). Lines split on `\n`. */
export function drawText(b: Bitmap, s: string, x: number, y: number, color: number): void {
  cleanText(s)
    .split('\n')
    .forEach((line, li) => {
      Array.from(line).forEach((ch, i) => {
        glyph(ch).forEach((row, ry) => {
          Array.from(row).forEach((p, rx) => {
            if (p === '#') setPx(b, x + i * FONT.advance + rx, y + li * FONT.line + ry, color);
          });
        });
      });
    });
}

export function textBitmap(s: string, color: number): Bitmap {
  const lines = cleanText(s).split('\n');
  const b = bitmap(Math.max(1, ...lines.map(textWidth)), lines.length * FONT.line - 1);
  drawText(b, s, 0, 0, color);
  return b;
}

/** A name tag: dark plate, coloured border, status dot, light text. */
export function nameTag(label: string, border: number, dot: number): Bitmap {
  const tw = textWidth(label);
  const b = bitmap(tw + 10, 9, 0x1b1b24);
  strokeRect(b, 0, 0, b.w, b.h, border);
  fillRect(b, 2, 3, 3, 3, dot);
  drawText(b, label, 7, 2, 0xf1f3f5);
  return b;
}

/** A speech bubble with a tail at the bottom centre. */
export function bubble(s: string, opts: { maxChars?: number } = {}): Bitmap {
  const max = opts.maxChars ?? 28;
  const t = cleanText(s);
  const text = t.length > max ? `${t.slice(0, max - 3)}...` : t;
  const w = textWidth(text) + 6;
  const h = 13;
  const b = bitmap(w, h);
  fillRect(b, 1, 0, w - 2, 10, 0xffffff);
  fillRect(b, 0, 1, w, 8, 0xffffff);
  const k = PALETTE.k ?? 0;
  fillRect(b, 1, 0, w - 2, 1, k);
  fillRect(b, 1, 9, w - 2, 1, k);
  fillRect(b, 0, 1, 1, 8, k);
  fillRect(b, w - 1, 1, 1, 8, k);
  const mid = Math.floor(w / 2);
  fillRect(b, mid - 1, 9, 3, 1, 0xffffff);
  fillRect(b, mid - 1, 10, 2, 1, 0xffffff);
  setPx(b, mid - 2, 10, k);
  setPx(b, mid + 1, 10, k);
  setPx(b, mid - 1, 11, k);
  setPx(b, mid, 11, k);
  drawText(b, text, 3, 2, 0x212529);
  return b;
}

/** A small floating icon: "?", "!", "z"… on a coloured disc. */
export function icon(ch: string, bg: number): Bitmap {
  const b = fromGrid(
    [
      '..kkkkk..',
      '.kCCCCCk.',
      'kCCCCCCCk',
      'kCCCCCCCk',
      'kCCCCCCCk',
      'kCCCCCCCk',
      'kCCCCCCCk',
      '.kCCCCCk.',
      '..kkkkk..',
    ],
    { C: bg },
  );
  drawText(b, ch, 3, 2, 0xffffff);
  return b;
}

// ---------- floor and walls ----------

type Material = { kind: 'wood' | 'carpet' | 'tile' | 'metal'; color: number };

const MATERIAL: Record<ZoneId | 'hall', Material> = {
  product: { kind: 'wood', color: 0xc99b6d },
  architecture: { kind: 'carpet', color: 0x8fa9c9 },
  engineering: { kind: 'carpet', color: 0xb9a88f },
  qa: { kind: 'tile', color: 0xc9bfe0 },
  break: { kind: 'tile', color: 0xe8c9a8 },
  review: { kind: 'carpet', color: 0xc99a9a },
  reception: { kind: 'wood', color: 0xb98a5e },
  owner: { kind: 'wood', color: 0x8f6447 },
  ops: { kind: 'metal', color: 0x8d99a6 },
  hall: { kind: 'wood', color: 0xd2ad84 },
};

function zoneAt(plan: Plan, x: number, y: number): ZoneId | 'hall' {
  for (const z of Object.values(plan.zones)) {
    const r = z.rect;
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return z.id;
  }
  return 'hall';
}

function floorPixel(m: Material, x: number, y: number, r: () => number): number {
  switch (m.kind) {
    case 'wood': {
      // Long planks in rows, staggered, with soft seams and a little grain.
      const row = Math.floor(y / 5);
      const len = 40;
      const offset = (row * 17) % len;
      const plankIndex = Math.floor((x + offset) / len);
      const tone = 0.95 + (((row * 31 + plankIndex * 17) % 7) / 7) * 0.08;
      const plank = shade(m.color, tone);
      if (y % 5 === 4) return shade(m.color, 0.84);
      if ((x + offset) % len === 0) return shade(m.color, 0.88);
      return r() < 0.05 ? shade(plank, 0.95) : plank;
    }
    case 'carpet':
      return r() < 0.35 ? shade(m.color, 0.9 + r() * 0.2) : m.color;
    case 'tile': {
      const grout = x % 8 === 0 || y % 8 === 0;
      const check = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
      return grout ? shade(m.color, 0.82) : check ? m.color : shade(m.color, 0.95);
    }
    case 'metal': {
      const stud = x % 6 === 2 && y % 6 === 2;
      return stud
        ? shade(m.color, 1.18)
        : x % 24 === 0 || y % 24 === 0
          ? shade(m.color, 0.8)
          : m.color;
    }
  }
}

/** The whole floor: materials per room, glass partitions with doorways, side walls, room names. */
export function floorBitmap(plan: Plan): Bitmap {
  const W = plan.floor.w * TILE;
  const H = plan.floor.h * TILE;
  const b = bitmap(W, H);
  const r = rng(42);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      setPx(b, x, y, floorPixel(MATERIAL[zoneAt(plan, x / TILE, y / TILE)], x, y, r));

  // Glass partitions: a frame line with posts, and a doorway in the middle of each side.
  const glass = 0x6c7f8d;
  const post = 0x3d4a55;
  for (const w of partitions(plan)) {
    const [g0, g1] = w.gap;
    for (let i = 0; i < w.len; i++) {
      if (i >= g0 && i < g1) continue;
      const x = w.horizontal ? w.x + i : w.x;
      const y = w.horizontal ? w.y : w.y + i;
      const c = i % TILE === 0 || i === g0 - 1 || i === g1 ? post : glass;
      setPx(b, x, y, c);
      setPx(b, w.horizontal ? x : x + 1, w.horizontal ? y + 1 : y, shade(c, 1.3));
    }
  }
  // Room names on small plates: on the partition above each room, or at the top edge of the
  // rooms along the window wall. Up there they stay clear of desks and name tags.
  for (const z of Object.values(plan.zones)) {
    const { x, y } = z.rect;
    const label = z.label.toUpperCase();
    const px0 = x * TILE + 6;
    const py0 = y === 0 ? 1 : y * TILE - 3;
    const w = textWidth(label) + 4;
    fillRect(b, px0, py0, w, FONT.h + 2, 0x2b2230);
    drawText(b, label, px0 + 2, py0 + 1, shade(MATERIAL[z.id].color, 1.05));
  }
  // Side walls and the front edge (with the entrance by reception).
  const wall = 0x5a4e64;
  fillRect(b, 0, 0, 3, H, wall);
  fillRect(b, W - 3, 0, 3, H, wall);
  for (let x = 0; x < W; x++) {
    const atDoor = Math.abs(x - plan.door.x * TILE) < TILE;
    if (!atDoor) {
      setPx(b, x, H - 1, wall);
      setPx(b, x, H - 2, wall);
      setPx(b, x, H - 3, shade(wall, 1.3));
    }
  }
  return b;
}

/** Sky colour for the window wall: navy at night, blue by day, warm at the edges of the day. */
export function skyColor(daylightLevel: number): { top: number; bottom: number } {
  const night = { top: 0x0b1030, bottom: 0x23284d };
  const dusk = { top: 0x3b3b78, bottom: 0xf08c5a };
  const day = { top: 0x5fa8e8, bottom: 0xbfe3ff };
  if (daylightLevel < 0.35) {
    const t = daylightLevel / 0.35;
    return { top: mix(night.top, dusk.top, t), bottom: mix(night.bottom, dusk.bottom, t) };
  }
  const t = Math.min(1, (daylightLevel - 0.35) / 0.4);
  return { top: mix(dusk.top, day.top, t), bottom: mix(dusk.bottom, day.bottom, t) };
}

/** The glass of the window wall, in wall pixels (from the top of the wall). */
export const WINDOW = { top: 6, bottom: WALL_TILES * TILE - 10 };
/** Window panes are this wide, mullion to mullion. */
export const PANE = 24;

/** The colour of the sky at the top and bottom of the glass, with clouds greying it over. */
export function skyTones(sky: SkyState): { top: number; bottom: number } {
  const base = skyColor(sky.daylight);
  // Heavy cloud is a darker grey by day; at night it glows faintly with the city's light.
  const grey = mix(mix(0x9aa3b0, 0x565d6c, sky.look.heavy), 0x222637, sky.nightfall);
  const k = sky.look.cover * (0.25 + sky.look.heavy * 0.6);
  return { top: mix(base.top, grey, k), bottom: mix(base.bottom, grey, k * 0.8) };
}

/** A round disc with a soft halo, for the sun. */
function disc(b: Bitmap, cx: number, cy: number, r: number, core: number, halo: number, k: number) {
  for (let y = -r - 3; y <= r + 3; y++)
    for (let x = -r - 3; x <= r + 3; x++) {
      const d = Math.hypot(x, y);
      const px = Math.round(cx + x);
      const py = Math.round(cy + y);
      if (py < WINDOW.top || py >= WINDOW.bottom) continue;
      const under = getPx(b, px, py);
      if (under === CLEAR) continue;
      if (d <= r) setPx(b, px, py, mix(under, core, k));
      else if (d <= r + 3) setPx(b, px, py, mix(under, halo, k * 0.45 * (1 - (d - r) / 3)));
    }
}

/**
 * The sky behind the glass: a gradient, stars at night (they twinkle as `beat` changes), and the
 * sun or the moon (with its phase) crossing from left to right. Clear outside the glass band.
 */
export function skyBitmap(w: number, sky: SkyState, beat = 0): Bitmap {
  const b = bitmap(w, WALL_TILES * TILE);
  const { top, bottom } = skyTones(sky);
  const band = WINDOW.bottom - WINDOW.top;
  for (let y = WINDOW.top; y < WINDOW.bottom; y++) {
    fillRect(b, 0, y, w, 1, mix(top, bottom, (y - WINDOW.top) / band));
  }
  // Stars, where the clouds leave gaps: fixed places, each blinking now and then.
  const starry = sky.nightfall * (1 - sky.look.cover * 0.9) * (1 - sky.look.fog);
  if (starry > 0.1) {
    for (let y = WINDOW.top; y < WINDOW.top + band * 0.7; y++)
      for (let x = 0; x < w; x++) {
        const n = y * 4099 + x;
        if (hash01(n, 11) > 1 / 55) continue;
        if (hash01(n, 13) > starry) continue;
        if (hash01(n, 20 + beat) < 0.25) continue;
        setPx(b, x, y, mix(getPx(b, x, y), 0xffffff, 0.35 + hash01(n, 7) * 0.45));
      }
  }
  // The sun, low and orange at the ends of the day, hidden behind heavy cloud.
  const seen = 1 - sky.look.cover * (0.35 + sky.look.heavy * 0.65);
  if (sky.sun.up && seen > 0.1) {
    const cx = 8 + sky.sun.across * (w - 16);
    const cy = WINDOW.bottom - 4 - sky.sun.altitude * band * 0.75;
    const low = 1 - sky.sun.altitude;
    disc(b, cx, cy, 4, mix(0xfff7d6, 0xffa94d, low), mix(0xfff3bf, 0xff8787, low), seen);
  }
  // The moon, lit on the right while waxing and on the left while waning.
  if (sky.moon.visible && seen > 0.1) {
    const cx = Math.round(8 + sky.moon.across * (w - 16));
    const cy = Math.round(WINDOW.bottom - 6 - sky.moon.altitude * band * 0.7);
    const r = 3;
    for (let y = -r; y <= r; y++) {
      const half = Math.sqrt(r * r - y * y);
      for (let x = -r; x <= r; x++) {
        if (Math.hypot(x, y) > r + 0.3) continue;
        const u = half > 0 ? x / half : 0; // -1 (left edge) .. 1 (right edge)
        const edge = 1 - 2 * sky.moon.lit;
        const lit = sky.moon.waxing ? u > edge : u < -edge;
        const under = getPx(b, cx + x, cy + y);
        if (under === CLEAR) continue;
        setPx(b, cx + x, cy + y, mix(under, lit ? 0xf1f3f5 : shade(under, 1.25), seen));
      }
    }
  }
  return b;
}

/**
 * The city across the street, on clear ground (the sky shows above it). Building windows light
 * up one by one as it gets dark, and haze over in fog.
 */
export function cityBitmap(w: number, sky: SkyState): Bitmap {
  const b = bitmap(w, WALL_TILES * TILE);
  const r = rng(99);
  const night = sky.nightfall;
  const lights = 0.05 + 0.5 * Math.max(night, sky.look.dim * 0.6);
  const haze = mix(0xc5ccd6, 0x30364a, night);
  let x = 0;
  while (x < w) {
    const bw = 10 + Math.floor(r() * 18);
    const bh = 12 + Math.floor(r() * (WINDOW.bottom - WINDOW.top - 8));
    const tone = r();
    const day = mix(0x6f86a6, 0x9fb3cc, tone);
    const dark = mix(0x141833, 0x2a2f55, tone);
    const body = mix(mix(day, dark, night), haze, sky.look.fog * 0.7);
    fillRect(b, x, WINDOW.bottom - bh, bw, bh, body);
    for (let wy = WINDOW.bottom - bh + 3; wy < WINDOW.bottom - 2; wy += 4)
      for (let wx = x + 2; wx < x + bw - 2; wx += 3) {
        // Each window has its own rank, so lights come on one at a time as dusk deepens.
        const lit = r() < lights;
        const glass = shade(body, night > 0.5 ? 0.8 : 1.15);
        setPx(b, wx, wy, lit ? mix(0xffd97a, haze, sky.look.fog * 0.5) : glass);
      }
    if (r() < 0.25) {
      fillRect(b, x + Math.floor(bw / 2), WINDOW.bottom - bh - 4, 1, 4, body); // antenna
      if (night > 0.5) setPx(b, x + Math.floor(bw / 2), WINDOW.bottom - bh - 5, 0xff6b6b);
    }
    x += bw + Math.floor(r() * 3);
  }
  return b;
}

/**
 * The wall itself, in front of the view: window frames every `PANE` pixels, a transom and sill,
 * plain wall where things hang (`solid` spans, x0..x1 in pixels) and the skirting. The panes are
 * clear, so the sky, clouds, city and weather behind show through.
 */
export function wallFrameBitmap(plan: Plan, solid: [number, number][] = []): Bitmap {
  const W = plan.floor.w * TILE;
  const H = WALL_TILES * TILE;
  const b = bitmap(W, H);
  const wall = 0x6b5f78;
  const frame = 0x2c2733;
  fillRect(b, 0, 0, W, WINDOW.top, wall);
  fillRect(b, 0, WINDOW.bottom, W, H - WINDOW.bottom, wall);
  fillRect(b, 0, WINDOW.top - 2, W, 2, frame);
  fillRect(b, 0, WINDOW.bottom, W, 2, frame);
  for (let mx = 0; mx < W; mx += PANE)
    fillRect(b, mx, WINDOW.top, 2, WINDOW.bottom - WINDOW.top, frame);
  fillRect(b, 0, WINDOW.top + 10, W, 1, shade(frame, 1.4));
  for (const [x0, x1] of solid) {
    fillRect(b, x0, WINDOW.top - 2, x1 - x0, WINDOW.bottom - WINDOW.top + 4, wall);
    fillRect(b, x0, WINDOW.top - 2, 1, WINDOW.bottom - WINDOW.top + 4, frame);
    fillRect(b, x1 - 1, WINDOW.top - 2, 1, WINDOW.bottom - WINDOW.top + 4, frame);
  }
  fillRect(b, 0, H - 8, W, 6, shade(wall, 0.85));
  fillRect(b, 0, H - 2, W, 2, 0x3a3242);
  fillRect(b, 0, 0, W, 2, 0x3a3242);
  return b;
}

/** The glass panes the sun shines through: [x0, x1] in pixels, skipping the solid spans. */
export function panes(plan: Plan, solid: [number, number][] = []): [number, number][] {
  const W = plan.floor.w * TILE;
  const out: [number, number][] = [];
  for (let x = 0; x < W; x += PANE) {
    const x0 = x + 2;
    const x1 = Math.min(W, x + PANE);
    if (x1 - x0 < 6) continue;
    if (solid.some(([a, b2]) => a < x1 && b2 > x0)) continue;
    out.push([x0, x1]);
  }
  return out;
}

/** A cloud: round lobes on a flat base, lit from above and shaded underneath. White, for tinting. */
export function cloudBitmap(variant: number): Bitmap {
  const r = rng(500 + variant);
  const w = 26 + Math.floor(r() * 20);
  const h = 11 + Math.floor(r() * 4);
  const b = bitmap(w, h);
  const base = h - 1;
  const lobes: { x: number; y: number; r: number }[] = [];
  for (let x = 4; x < w - 4; x += 4 + Math.floor(r() * 4)) {
    const rad = 3 + r() * Math.min(5, h - 5);
    lobes.push({ x, y: base - rad * 0.6, r: rad });
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const inLobe = lobes.some((l) => Math.hypot(x - l.x, y - l.y) <= l.r);
      const inBase = y >= base - 3 && x >= 2 && x < w - 2;
      if (!inLobe && !inBase) continue;
      const rim = !lobes.some((l) => Math.hypot(x - l.x, y - 1 - l.y) <= l.r) && y < base - 2;
      setPx(
        b,
        x,
        y,
        y >= base - 1 ? 0xc3c9d3 : rim ? 0xffffff : y >= base - 3 ? 0xdde1e7 : 0xf1f3f5,
      );
    }
  return b;
}

/** The art for a piece of floor furniture (its size matches the layout's `w`×`h`). */
export function furnitureBitmap(f: Furniture): Bitmap {
  switch (f.kind) {
    case 'plant':
      return plant();
    case 'shelf':
      return bookshelf(f.variant ?? 1);
    case 'cooler':
      return waterCooler();
    case 'bench':
      return testBench();
    case 'fridge':
      return fridge();
    case 'coffee':
      return coffeeMachine();
    case 'sofa':
      return sofa(f.w, SOFA_COLORS[(f.variant ?? 0) % SOFA_COLORS.length]);
    case 'lamp':
      return floorLamp();
    case 'tv':
      return tvStand();
    case 'arcade':
      return arcadeCabinet(f.variant ?? 0);
    case 'foosball':
      return foosballTable();
    case 'pingpong':
      return pingPongTable();
    case 'beanbag':
      return beanbag(f.variant ?? 0);
    case 'vending':
      return vendingMachine();
    case 'aquarium':
      return aquarium();
    case 'armchair':
      return armchair(f.variant ?? 0);
    case 'sidetable':
      return sideTable();
    case 'coatrack':
      return coatRack();
    case 'trophy':
      return trophyCase();
    case 'rug':
      return rug(f.w, f.h, RUG_COLORS[(f.variant ?? 0) % RUG_COLORS.length] ?? 0x5f3dc4);
    case 'cabinet':
      return cabinet();
    case 'reception':
      return desk(f.w, f.h, 0xa0704a);
    case 'meeting':
      return desk(f.w, f.h, 0xc8a27a);
    case 'chair':
      return chair();
    case 'rack':
      return serverRack();
  }
}
