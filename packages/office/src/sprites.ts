/**
 * Original pixel art for the office, as plain data: every sprite is a `Bitmap` built from a text
 * grid or drawn with a few primitives. No DOM here, so the art is unit-tested and can be replaced
 * piece by piece (e.g. by generated sprites, Q-007) without touching the renderer.
 *
 * Grids use one character per pixel; `.` is transparent. Upper-case recolour targets (H hair,
 * S skin, T shirt, P trousers, F folder) are filled per agent or project.
 */
import { FLOOR, TILE, WALL_TILES, ZONES, type ZoneId } from './layout.js';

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

export type HairStyle = 'short' | 'long' | 'bun';
export type Pose = 'stand' | 'walk1' | 'walk2' | 'type1' | 'type2';

const HEAD_FRONT: Record<HairStyle, string[]> = {
  short: [
    '...kkkkkk...',
    '..kHHHHHHk..',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHSSSSSSHk.',
    '.kSSeSSeSSk.',
    '.kSSSSSSSSk.',
    '..kSSssSSk..',
    '...kkkkkk...',
  ],
  long: [
    '...kkkkkk...',
    '..kHHHHHHk..',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHHSSSSHHk.',
    '.kHSeSSeSHk.',
    '.kHSSSSSSHk.',
    '.kHHSssSHHk.',
    '..kHkkkkHk..',
  ],
  bun: [
    '....kkkk....',
    '...kHHHHk...',
    '..kkHHHHkk..',
    '.kHHHHHHHHk.',
    '.kHSSSSSSHk.',
    '.kSSeSSeSSk.',
    '.kSSSSSSSSk.',
    '..kSSssSSk..',
    '...kkkkkk...',
  ],
};

const HEAD_BACK: Record<HairStyle, string[]> = {
  short: [
    '...kkkkkk...',
    '..kHHHHHHk..',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.khHHHHHHhk.',
    '..khhhhhhk..',
    '...kkkkkk...',
  ],
  long: [
    '...kkkkkk...',
    '..kHHHHHHk..',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.khHHHHHHhk.',
    '..kkkkkkkk..',
  ],
  bun: [
    '....kkkk....',
    '...kHHHHk...',
    '..kkHHHHkk..',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.kHHHHHHHHk.',
    '.khHHHHHHhk.',
    '..khhhhhhk..',
    '...kkkkkk...',
  ],
};

const TORSO: Record<Pose, string[]> = {
  stand: ['..kTTTTTTk..', '.kTTTTTTTTk.', '.kTtTTTTtTk.', '.kSkTTTTkSk.'],
  walk1: ['..kTTTTTTk..', '.kTTTTTTTTk.', '.kStTTTTtTk.', '.kkkTTTTkSk.'],
  walk2: ['..kTTTTTTk..', '.kTTTTTTTTk.', '.kTtTTTTtSk.', '.kSkTTTTkkk.'],
  type1: ['..kTTTTTTk..', '.kTTTTTTTTk.', '.kTtSTTTtTk.', '.kkkTTTTkSk.'],
  type2: ['..kTTTTTTk..', '.kTTTTTTTTk.', '.kTtTTTStTk.', '.kSkTTTTkkk.'],
};

const LEGS: Record<Pose, string[]> = {
  stand: ['..kPPPPPPk..', '..kPPkkPPk..', '..kPk..kPk..', '..kk....kk..'],
  walk1: ['..kPPPPPPk..', '..kPPkkPPk..', '..kPk..kk...', '..kk........'],
  walk2: ['..kPPPPPPk..', '..kPPkkPPk..', '...kk..kPk..', '........kk..'],
  type1: ['..kPPPPPPk..', '..kPPkkPPk..', '..kPk..kPk..', '..kk....kk..'],
  type2: ['..kPPPPPPk..', '..kPPkkPPk..', '..kPk..kPk..', '..kk....kk..'],
};

export type Look = { hair: number; skin: number; shirt: number; pants: number; style: HairStyle };

const HAIR = [0x2b1d16, 0x4a2f1f, 0x8d5524, 0xd9a441, 0x1f1f1f, 0xb5651d, 0x9a9a9a, 0x6b2737];
const SKIN = [0xf6d2b0, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524];
const PANTS = [0x3b3f5c, 0x2f3542, 0x4b3b2f, 0x34495e];
const STYLES: HairStyle[] = ['short', 'long', 'bun', 'short'];

/** A stable look per agent id; the shirt is the role colour. */
export function lookFor(id: string, shirt: number): Look {
  const r = rng(hash(id));
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)] ?? (xs[0] as T);
  return { hair: pick(HAIR), skin: pick(SKIN), pants: pick(PANTS), style: pick(STYLES), shirt };
}

export const PERSON = { w: 12, h: 17 };

/** A 12×17 person, feet at the bottom row. */
export function person(
  look: Look,
  opts: { pose?: Pose; facing?: 'front' | 'back'; eyesClosed?: boolean } = {},
): Bitmap {
  const pose = opts.pose ?? 'stand';
  const head = (opts.facing === 'back' ? HEAD_BACK : HEAD_FRONT)[look.style];
  const rows = [...head, ...TORSO[pose], ...LEGS[pose]];
  return fromGrid(rows, {
    H: look.hair,
    S: look.skin,
    T: look.shirt,
    P: look.pants,
    ...(opts.eyesClosed && { e: shade(look.skin, 0.6) }),
  });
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

function zoneAt(x: number, y: number): ZoneId | 'hall' {
  for (const z of Object.values(ZONES)) {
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
export function floorBitmap(): Bitmap {
  const W = FLOOR.w * TILE;
  const H = FLOOR.h * TILE;
  const b = bitmap(W, H);
  const r = rng(42);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      setPx(b, x, y, floorPixel(MATERIAL[zoneAt(x / TILE, y / TILE)], x, y, r));

  // Glass partitions: a frame line with posts, and a doorway in the middle of each side.
  const glass = 0x6c7f8d;
  const post = 0x3d4a55;
  const door = 2 * TILE;
  const edge = (x0: number, y0: number, len: number, horizontal: boolean) => {
    const gapStart = Math.floor(len / 2 - door / 2);
    for (let i = 0; i < len; i++) {
      if (i >= gapStart && i < gapStart + door) continue;
      const x = horizontal ? x0 + i : x0;
      const y = horizontal ? y0 : y0 + i;
      const c = i % TILE === 0 || i === gapStart - 1 || i === gapStart + door ? post : glass;
      setPx(b, x, y, c);
      setPx(b, horizontal ? x : x + 1, horizontal ? y + 1 : y, shade(c, 1.3));
    }
  };
  for (const z of Object.values(ZONES)) {
    const { x, y, w, h } = z.rect;
    if (y > 0) edge(x * TILE, y * TILE, w * TILE, true);
    if (y + h < FLOOR.h) edge(x * TILE, (y + h) * TILE - 2, w * TILE, true);
    if (x > 0) edge(x * TILE, y * TILE, h * TILE, false);
    if (x + w < FLOOR.w) edge((x + w) * TILE - 2, y * TILE, h * TILE, false);
    const label = z.label.toUpperCase();
    drawText(b, label, x * TILE + 5, y * TILE + 5, shade(MATERIAL[z.id].color, 0.62));
  }
  // Side walls and the front edge (with the entrance by reception).
  const wall = 0x5a4e64;
  fillRect(b, 0, 0, 3, H, wall);
  fillRect(b, W - 3, 0, 3, H, wall);
  for (let x = 0; x < W; x++) {
    const atDoor = Math.abs(x - 3 * TILE) < TILE;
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

/**
 * The window wall along the top: a city skyline behind tall windows. Lit windows in the
 * buildings increase as it gets dark. `solid` spans (x0, x1 in pixels) are plain wall, for the
 * TV, whiteboard and boards hung there.
 */
export function wallBitmap(daylightLevel: number, solid: [number, number][] = []): Bitmap {
  const W = FLOOR.w * TILE;
  const H = WALL_TILES * TILE;
  const b = bitmap(W, H);
  const wall = 0x6b5f78;
  fillRect(b, 0, 0, W, H, wall);
  const sky = skyColor(daylightLevel);
  const top = 6;
  const bottom = H - 10;
  for (let y = top; y < bottom; y++) {
    const c = mix(sky.top, sky.bottom, (y - top) / (bottom - top));
    fillRect(b, 0, y, W, 1, c);
  }
  // Skyline: deterministic buildings with windows.
  const r = rng(99);
  const dark = daylightLevel < 0.4;
  let x = 0;
  while (x < W) {
    const bw = 10 + Math.floor(r() * 18);
    const bh = 12 + Math.floor(r() * (bottom - top - 8));
    const body = dark ? mix(0x141833, 0x2a2f55, r()) : mix(0x6f86a6, 0x9fb3cc, r());
    fillRect(b, x, bottom - bh, bw, bh, body);
    for (let wy = bottom - bh + 3; wy < bottom - 2; wy += 4)
      for (let wx = x + 2; wx < x + bw - 2; wx += 3) {
        const lit = r() < (dark ? 0.45 : 0.08);
        setPx(b, wx, wy, lit ? 0xffd97a : shade(body, dark ? 0.8 : 1.15));
      }
    if (r() < 0.25) fillRect(b, x + Math.floor(bw / 2), bottom - bh - 4, 1, 4, body); // antenna
    x += bw + Math.floor(r() * 3);
  }
  // Window frames: mullions every 24px, a transom, the sill.
  const frame = 0x2c2733;
  fillRect(b, 0, top - 2, W, 2, frame);
  fillRect(b, 0, bottom, W, 2, frame);
  for (let mx = 0; mx < W; mx += 24) fillRect(b, mx, top, 2, bottom - top, frame);
  fillRect(b, 0, top + 10, W, 1, shade(frame, 1.4));
  // Solid wall where things hang.
  for (const [x0, x1] of solid) {
    fillRect(b, x0, top - 2, x1 - x0, bottom - top + 4, wall);
    fillRect(b, x0, top - 2, 1, bottom - top + 4, frame);
    fillRect(b, x1 - 1, top - 2, 1, bottom - top + 4, frame);
  }
  // Skirting at the bottom of the wall.
  fillRect(b, 0, H - 8, W, 6, shade(wall, 0.85));
  fillRect(b, 0, H - 2, W, 2, 0x3a3242);
  fillRect(b, 0, 0, W, 2, 0x3a3242);
  return b;
}
