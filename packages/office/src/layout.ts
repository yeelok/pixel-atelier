import type { AgentRole, Stage } from '@pixel-atelier/events';

/**
 * The office floor plan (office-view.md §1): the pipeline laid out as rooms, so a job's folder
 * physically moves through the office. Seen from above at a slight angle: the window wall runs
 * along the top, and coordinates are in floor tiles with (0,0) at the top-left of the floor.
 *
 * The office fills the window (S4-Q47, S4-Q48): the standard plan is always the heart of the
 * floor, and on wider or taller screens it grows open-plan annexes (desks with background
 * staff, a cooler, a sofa) to the sides or along the front. Phones get a tall plan with the
 * same rooms in two columns. Every room keeps its size and furniture in every plan.
 */
export type ZoneId =
  | 'reception'
  | 'product'
  | 'architecture'
  | 'engineering'
  | 'qa'
  | 'review'
  | 'ops'
  | 'owner'
  | 'break';

export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

export type Zone = { id: ZoneId; label: string; rect: Rect; floor: number };

export const ZONE_IDS: readonly ZoneId[] = [
  'product',
  'architecture',
  'engineering',
  'qa',
  'break',
  'review',
  'reception',
  'owner',
  'ops',
];

export const ZONE_LABEL: Record<ZoneId, string> = {
  product: 'Product corner',
  architecture: 'Architecture room',
  engineering: 'Engineering pod',
  qa: 'QA lab',
  break: 'Break room',
  review: 'Review desk',
  reception: 'Reception',
  owner: 'Your office',
  ops: 'Server room',
};

/** Every room is the same size in every plan, so its furniture fits. */
const ZONE_SIZE: Record<ZoneId, { w: number; h: number; floor: number }> = {
  product: { w: 6, h: 5, floor: 0xe9d8a6 },
  architecture: { w: 5, h: 5, floor: 0xbfd7ea },
  engineering: { w: 6, h: 6, floor: 0xcfe3c1 },
  qa: { w: 5, h: 6, floor: 0xd9c9e8 },
  break: { w: 5, h: 5, floor: 0xf1c6a8 },
  review: { w: 5, h: 4, floor: 0xf3d1d1 },
  reception: { w: 6, h: 4, floor: 0xd8d2c4 },
  owner: { w: 6, h: 4, floor: 0xc9b79c },
  ops: { w: 5, h: 4, floor: 0xb8c4cc },
};

/** Which room each stage's folder sits in. Gates land on the owner's desk (FR-008). */
export function zoneOfStage(stage: Stage, resumeStage?: Stage | null): ZoneId {
  switch (stage) {
    case 'queued':
      return 'reception';
    case 'spec':
      return 'product';
    case 'design':
      return 'architecture';
    case 'build':
      return 'engineering';
    case 'review':
      return 'review';
    case 'deploy':
    case 'done':
      return 'ops';
    case 'gate_spec':
    case 'gate_design':
    case 'gate_release':
      return 'owner';
    case 'paused':
      return resumeStage && resumeStage !== 'paused' ? zoneOfStage(resumeStage) : 'reception';
    case 'failed':
      return 'reception';
  }
}

export const ROLE_ZONE: Record<AgentRole, ZoneId> = {
  pm: 'product',
  architect: 'architecture',
  engineer: 'engineering',
  qa: 'qa',
  reviewer: 'review',
  devops: 'ops',
};

export const ROLE_LABEL: Record<AgentRole, string> = {
  pm: 'PM',
  architect: 'Architect',
  engineer: 'Engineer',
  qa: 'QA',
  reviewer: 'Reviewer',
  devops: 'DevOps',
};

/** Shirt colours per role. */
export const ROLE_COLOR: Record<AgentRole, number> = {
  pm: 0xd9480f,
  architect: 0x1971c2,
  engineer: 0x2f9e44,
  qa: 0x7048e8,
  reviewer: 0xc2255c,
  devops: 0x495057,
};

/** Art pixels per floor tile. The renderer scales the whole scene up, pixel for pixel. */
export const TILE = 16;
/** Height of the window wall above the floor, in tiles. */
export const WALL_TILES = 4;

/** Tile coordinates to world (art) pixels: a plain top-down projection. */
export function toWorld(p: Point): Point {
  return { x: p.x * TILE, y: p.y * TILE };
}

/** An agent's feet are this many art pixels below its position point (so desks hide legs). */
export const FEET = 6;

/** Doorway width in every glass partition, in art pixels. */
export const DOORWAY = 2 * TILE;

export type FurnitureKind =
  | 'plant'
  | 'shelf'
  | 'cooler'
  | 'bench'
  | 'fridge'
  | 'coffee'
  | 'sofa'
  | 'reception'
  | 'meeting'
  | 'chair'
  | 'rack';

/**
 * Furniture on the floor: bottom centre in tiles, art size in pixels, and how many pixel rows
 * at the bottom stand on the floor (the rest overhangs, so people can walk behind it).
 */
export type Furniture = {
  kind: FurnitureKind;
  at: Point;
  w: number;
  h: number;
  foot: number;
  variant?: number;
};

/**
 * Places an idle agent can wander to (feet positions in tiles). Each holds one person;
 * spots in the same `group` chat with each other. `gives: 'mug'` sends them back with coffee.
 */
export type Spot = {
  id: string;
  feet: Point;
  pose: 'stand' | 'sit' | 'drink';
  facing: 'front' | 'back';
  /** Seconds to stay, min and max. */
  stay: [number, number];
  weight: number;
  group?: string;
  gives?: 'mug';
  /** Drawn in front of the furniture it sits on (pixels added to the depth sort). */
  zBias?: number;
  /** Also used while the team is on a usage break. */
  breakSpot?: boolean;
};

/** Things hung on the window wall, by their left edge in pixels (whiteboard and blueprint optional). */
export type WallHangings = {
  whiteboard?: number;
  clock: number;
  blueprint?: number;
  tv: number;
  fame: number;
};

/** `standard`, `tall`, or the standard plan grown by annexes: `standard+s6` (6 tiles each side), `standard+b4` (4 rows along the front). */
export type PlanId = string;

export type AnnexSide = 'left' | 'right' | 'bottom';

/** Open-plan floor around the designed office. */
export type Annex = { rect: Rect; side: AnnexSide };

/** A desk in an annex for background staff. Some desks are empty. */
export type StaffDesk = { id: string; seat: Point; staffed: boolean };

export type Plan = {
  id: PlanId;
  floor: { w: number; h: number };
  zones: Record<ZoneId, Zone>;
  /** The entrance on the front edge, where temp hires walk in and out. */
  door: Point;
  /** The owner's desk, where gate folders glow (FR-019). */
  ownerDesk: Point;
  /** Centre of the hall lounge (its rug). */
  lounge: Point;
  furniture: Furniture[];
  spots: Spot[];
  wall: WallHangings;
  /** Where the designed office sits on the floor; anything outside it is an annex. */
  core: Rect;
  annexes: Annex[];
  staffDesks: StaffDesk[];
};

// ---------- room contents, in tiles from each room's top-left ----------

const plant = (x: number, y: number): Furniture => ({
  kind: 'plant',
  at: { x, y },
  w: 10,
  h: 13,
  foot: 4,
});
const shelf = (x: number, y: number, variant: number): Furniture => ({
  kind: 'shelf',
  at: { x, y },
  w: 18,
  h: 26,
  foot: 6,
  variant,
});

type SpotSpec = Omit<Spot, 'feet'> & { feet: Point; window?: boolean };

const stand = (
  id: string,
  x: number,
  y: number,
  stay: [number, number],
  weight: number,
  extra: Partial<SpotSpec> = {},
): SpotSpec => ({
  id,
  feet: { x, y },
  pose: 'stand',
  facing: 'back',
  stay,
  weight,
  ...extra,
});
const seat = (id: string, x: number, y: number, group: string, stay: [number, number]) =>
  ({
    id,
    feet: { x, y },
    pose: 'sit',
    facing: 'front',
    stay,
    weight: 6,
    group,
    breakSpot: true,
  }) satisfies SpotSpec;

/** What stands in each room. Spots marked `window` only exist when the room is on the window wall. */
const ROOM_KIT: Record<ZoneId, { furniture: Furniture[]; spots: SpotSpec[] }> = {
  product: {
    furniture: [plant(0.7, 1.4), shelf(5.3, 1.7, 1)],
    spots: [
      stand('window-pm', 1.7, 0.75, [8, 15], 5, { window: true }),
      stand('shelf-pm', 5.3, 2.05, [6, 12], 5),
    ],
  },
  architecture: {
    furniture: [plant(4.4, 1.3)],
    spots: [stand('window-arch', 2.6, 0.75, [8, 15], 5, { window: true })],
  },
  engineering: {
    furniture: [{ kind: 'cooler', at: { x: 0.6, y: 1.6 }, w: 8, h: 15, foot: 4 }, plant(5.4, 1.3)],
    spots: [
      {
        ...stand('cooler-1', 1.3, 1.8, [8, 16], 10, { group: 'cooler', breakSpot: true }),
        pose: 'drink',
        facing: 'front',
      },
      {
        ...stand('cooler-2', 0.2, 2.3, [8, 16], 10, { group: 'cooler', breakSpot: true }),
        pose: 'drink',
        facing: 'front',
      },
    ],
  },
  qa: {
    furniture: [{ kind: 'bench', at: { x: 3, y: 5.7 }, w: 30, h: 12, foot: 8 }, plant(4.4, 1.3)],
    spots: [stand('window-qa', 3.5, 0.75, [8, 15], 5, { window: true })],
  },
  break: {
    furniture: [
      { kind: 'fridge', at: { x: 0.6, y: 2.3 }, w: 14, h: 24, foot: 8 },
      { kind: 'coffee', at: { x: 4.3, y: 1.5 }, w: 10, h: 12, foot: 6 },
      { kind: 'sofa', at: { x: 2.5, y: 4.7 }, w: 40, h: 16, foot: 8 },
      { ...plant(4.5, 4.75) },
    ],
    spots: [
      stand('coffee', 4.3, 1.95, [4, 7], 25, { gives: 'mug' }),
      stand('fridge', 1.5, 2.55, [4, 8], 8),
      ...[1.7, 2.5, 3.3].map((x, i) => ({
        ...seat(`sofa-${String(i + 1)}`, x, 4.55, 'sofa', [20, 40]),
        zBias: 4,
      })),
    ],
  },
  review: {
    furniture: [shelf(4.3, 1.7, 3), plant(0.6, 1.5)],
    spots: [stand('shelf-review', 3.3, 1.9, [6, 12], 5)],
  },
  reception: {
    furniture: [
      { kind: 'reception', at: { x: 2.6, y: 2.3 }, w: 44, h: 14, foot: 9 },
      plant(0.6, 3.7),
      plant(5.4, 3.7),
    ],
    spots: [],
  },
  owner: { furniture: [shelf(5.4, 1.6, 2), plant(0.6, 1.4)], spots: [] },
  ops: {
    furniture: [
      { kind: 'rack', at: { x: 4.45, y: 1.85 }, w: 14, h: 28, foot: 8 },
      { kind: 'rack', at: { x: 4.45, y: 3.75 }, w: 14, h: 28, foot: 8 },
    ],
    spots: [],
  },
};

/** Where the owner's desk stands in their office. */
const OWNER_DESK_AT: Point = { x: 3, y: 1.5 };

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

type PlanSpec = {
  id: PlanId;
  floor: { w: number; h: number };
  rooms: Record<ZoneId, Point>;
  doorX: number;
  lounge: Point;
  /** Hall plants, and hall spots (in floor tiles). */
  plants: Point[];
  spots: SpotSpec[];
  wall: WallHangings;
  core: Rect;
  annexes: Annex[];
};

/** Seat to seat across a row of staff desks, and row to row (tiles). */
const DESK_GAP = 2.4;
const ROW_GAP = 2.6;

/**
 * Fill an annex: rows of staff desks, with a walkway kept clear by the core's doorways, and a
 * corner with a water cooler (and a sofa when there is room) for breaks.
 */
function annexKit(
  a: Annex,
  core: Rect,
): { furniture: Furniture[]; spots: SpotSpec[]; seats: Point[] } {
  const r = a.rect;
  const furniture: Furniture[] = [];
  const spots: SpotSpec[] = [];
  const seats: Point[] = [];
  const tag = `annex-${a.side}`;
  const cooler = (cx: number, cy: number, dir: 1 | -1) => {
    furniture.push({ kind: 'cooler', at: { x: cx, y: cy }, w: 8, h: 15, foot: 4 });
    for (const [i, [dx, dy]] of (
      [
        [0.7, 0.2],
        [-0.4, 0.7],
      ] as const
    ).entries()) {
      spots.push({
        ...stand(`${tag}-cooler-${String(i + 1)}`, cx + dx * dir, cy + dy, [8, 16], 8, {
          group: `${tag}-cooler`,
          breakSpot: true,
        }),
        pose: 'drink',
        facing: 'front',
      });
    }
  };
  if (a.side === 'bottom') {
    // Rows along the front, leaving clear the way from each doorway above (reception's leads
    // to the entrance).
    const clear = [
      [1.8, 4.2],
      [9, 11],
      [18.5, 20.5],
    ].map(([x0 = 0, x1 = 0]) => [core.x + x0, core.x + x1] as const);
    for (let y = r.y + 1.7; y + 1.3 <= r.y + r.h - 0.5; y += ROW_GAP) {
      let x = r.x + 1.2;
      while (x <= r.x + r.w - 1.2) {
        const blocked = clear.some(([x0, x1]) => x + 0.85 > x0 && x - 0.85 < x1);
        if (blocked) x += 0.2;
        else {
          seats.push({ x, y });
          x += DESK_GAP;
        }
      }
    }
    furniture.push(plant(r.x + 0.6, r.y + r.h - 0.3), plant(r.x + r.w - 0.6, r.y + r.h - 0.3));
    cooler(r.x + r.w - 1, r.y + 1.1, -1);
    return { furniture, spots, seats };
  }
  // Side annexes: a walkway down the side facing the core (its doorways open onto it).
  const outer = a.side === 'left' ? r.x : r.x + r.w;
  const inward = a.side === 'left' ? 1 : -1;
  const lo = r.x + (a.side === 'right' ? 1.3 : 0.4) + 0.75;
  const hi = r.x + r.w - (a.side === 'left' ? 1.3 : 0.4) - 0.75;
  const cols = hi >= lo ? Math.floor((hi - lo) / DESK_GAP) + 1 : 0;
  const first = (lo + hi) / 2 - ((cols - 1) * DESK_GAP) / 2;
  for (let y = r.y + 1.8; y + 1.3 <= r.y + r.h - 2.4; y += ROW_GAP)
    for (let k = 0; k < cols; k++) seats.push({ x: first + k * DESK_GAP, y });
  const walkway = a.side === 'left' ? r.x + r.w - 0.65 : r.x + 0.65;
  spots.push({ ...stand(`${tag}-window`, walkway, 0.75, [8, 15], 5), window: true });
  // The break corner at the bottom: a cooler by the outer wall, a sofa beside it, a plant.
  const by = r.y + r.h;
  cooler(outer + 0.9 * inward, by - 0.9, inward);
  if (r.w >= 6) {
    const sx = outer + 3.2 * inward;
    furniture.push({ kind: 'sofa', at: { x: sx, y: by - 1.1 }, w: 40, h: 16, foot: 8 });
    [-0.8, 0, 0.8].forEach((dx, i) => {
      spots.push({
        ...seat(`${tag}-sofa-${String(i + 1)}`, sx + dx, by - 1.25, `${tag}-sofa`, [20, 40]),
        zBias: 4,
      });
    });
  }
  furniture.push(plant(walkway, by - 0.3));
  return { furniture, spots, seats };
}

function makePlan(p: PlanSpec): Plan {
  const zones = Object.fromEntries(
    ZONE_IDS.map((id) => {
      const s = ZONE_SIZE[id];
      const o = p.rooms[id];
      return [
        id,
        { id, label: ZONE_LABEL[id], rect: { x: o.x, y: o.y, w: s.w, h: s.h }, floor: s.floor },
      ];
    }),
  ) as Record<ZoneId, Zone>;
  const furniture: Furniture[] = [];
  const spots: Spot[] = [];
  const keep = ({ window, ...s }: SpotSpec, o: Point): Spot | null =>
    window && o.y > 0 ? null : { ...s, feet: add(o, s.feet) };
  for (const id of ZONE_IDS) {
    const o = p.rooms[id];
    const kit = ROOM_KIT[id];
    for (const f of kit.furniture) furniture.push({ ...f, at: add(o, f.at) });
    for (const s of kit.spots) {
      const k = keep(s, o);
      if (k) spots.push(k);
    }
  }
  // The hall lounge: three chairs behind a meeting table, on a rug.
  const l = p.lounge;
  for (const dx of [-1.4, 0, 1.4]) {
    furniture.push({ kind: 'chair', at: { x: l.x + dx, y: l.y - 0.3 }, w: 14, h: 10, foot: 0 });
  }
  furniture.push({ kind: 'meeting', at: { x: l.x, y: l.y + 0.7 }, w: 52, h: 12, foot: 8 });
  [-1.4, 0, 1.4].forEach((dx, i) => {
    spots.push(seat(`lounge-${String(i + 1)}`, l.x + dx, l.y - 0.05, 'lounge', [15, 30]));
  });
  for (const at of p.plants) furniture.push(plant(at.x, at.y));
  for (const s of p.spots) {
    const k = keep(s, { x: 0, y: 0 });
    if (k) spots.push(k);
  }
  const staffDesks: StaffDesk[] = [];
  for (const a of p.annexes) {
    const kit = annexKit(a, p.core);
    furniture.push(...kit.furniture);
    for (const s of kit.spots) {
      const k = keep(s, { x: 0, y: 0 });
      if (k) spots.push(k);
    }
    for (const seat of kit.seats) {
      const i = staffDesks.length;
      // About four in five desks have someone at them.
      staffDesks.push({ id: `staff-${String(i)}`, seat, staffed: (i * 7 + 3) % 5 !== 0 });
    }
  }
  return {
    id: p.id,
    floor: p.floor,
    zones,
    door: { x: p.doorX, y: p.floor.h },
    ownerDesk: add(p.rooms.owner, OWNER_DESK_AT),
    lounge: p.lounge,
    furniture,
    spots,
    wall: p.wall,
    core: p.core,
    annexes: p.annexes,
    staffDesks,
  };
}

/** The standard plan moved right by `side` tiles, with annexes either side or along the front. */
function grow(base: PlanSpec, side: number, bottom: number): PlanSpec {
  const shift = (q: Point): Point => ({ x: q.x + side, y: q.y });
  const core: Rect = { x: side, y: 0, w: base.floor.w, h: base.floor.h };
  const annexes: Annex[] = [];
  if (side > 0)
    annexes.push(
      { rect: { x: 0, y: 0, w: side, h: core.h }, side: 'left' },
      { rect: { x: core.x + core.w, y: 0, w: side, h: core.h }, side: 'right' },
    );
  if (bottom > 0)
    annexes.push({ rect: { x: core.x, y: core.h, w: core.w, h: bottom }, side: 'bottom' });
  const px = side * TILE;
  const w = base.wall;
  return {
    ...base,
    id: `${base.id}+${side > 0 ? `s${String(side)}` : `b${String(bottom)}`}`,
    floor: { w: base.floor.w + 2 * side, h: base.floor.h + bottom },
    rooms: Object.fromEntries(Object.entries(base.rooms).map(([k, v]) => [k, shift(v)])) as Record<
      ZoneId,
      Point
    >,
    doorX: base.doorX + side,
    lounge: shift(base.lounge),
    plants: base.plants.map(shift),
    spots: base.spots.map((sp) => ({ ...sp, feet: shift(sp.feet) })),
    wall: {
      clock: w.clock + px,
      tv: w.tv + px,
      fame: w.fame + px,
      ...(w.whiteboard === undefined ? {} : { whiteboard: w.whiteboard + px }),
      ...(w.blueprint === undefined ? {} : { blueprint: w.blueprint + px }),
    },
    core,
    annexes,
  };
}

const hallPair = (a: Point, b: Point): SpotSpec[] => [
  { ...stand('hall-1', a.x, a.y, [3, 6], 4, { group: 'hall' }), facing: 'front' },
  { ...stand('hall-2', b.x, b.y, [3, 6], 4, { group: 'hall' }), facing: 'front' },
];
const hallSpot = (x: number, y: number): SpotSpec => ({
  ...stand('hall-3', x, y, [3, 6], 4),
  facing: 'front',
});

const STANDARD: PlanSpec = {
  id: 'standard',
  floor: { w: 22, h: 14 },
  rooms: {
    product: { x: 0, y: 0 },
    architecture: { x: 6, y: 0 },
    engineering: { x: 11, y: 0 },
    qa: { x: 17, y: 0 },
    break: { x: 0, y: 5 },
    review: { x: 17, y: 6 },
    reception: { x: 0, y: 10 },
    owner: { x: 7, y: 10 },
    ops: { x: 17, y: 10 },
  },
  doorX: 3,
  lounge: { x: 11, y: 8.2 },
  plants: [
    { x: 6.5, y: 6.9 },
    { x: 16.4, y: 9.7 },
  ],
  spots: [...hallPair({ x: 7.5, y: 9.4 }, { x: 8.4, y: 9.6 }), hallSpot(14.6, 5.9)],
  wall: { whiteboard: 14, clock: 121, blueprint: 146, tv: 198, fame: 288 },
  core: { x: 0, y: 0, w: 22, h: 14 },
  annexes: [],
};

/** Annex widths each side (tiles) and front rows the standard plan can grow by. */
const SIDE_STEPS = [4, 6, 8, 10, 12, 14, 16];
const FRONT_STEPS = [4, 7];

/**
 * The designed plans. Aspect ratios (floor plus window wall): standard 22×18 ≈ 1.2, tall
 * 14×28 = 0.5.
 */
export const PLANS = {
  standard: makePlan(STANDARD),
  // Two columns of rooms either side of a corridor, the lounge at the bottom right.
  tall: makePlan({
    id: 'tall',
    floor: { w: 14, h: 24 },
    rooms: {
      product: { x: 0, y: 0 },
      engineering: { x: 0, y: 5 },
      break: { x: 0, y: 11 },
      owner: { x: 0, y: 16 },
      reception: { x: 0, y: 20 },
      architecture: { x: 9, y: 0 },
      qa: { x: 9, y: 5 },
      review: { x: 9, y: 11 },
      ops: { x: 9, y: 15 },
    },
    doorX: 3,
    lounge: { x: 10.8, y: 21.2 },
    plants: [
      { x: 8.4, y: 1.3 },
      { x: 6.6, y: 23.7 },
    ],
    spots: [
      ...hallPair({ x: 7, y: 13.4 }, { x: 8, y: 13.6 }),
      hallSpot(7.5, 6.2),
      stand('window-hall', 7.4, 0.75, [8, 15], 6, { window: true }),
    ],
    wall: { clock: 10, tv: 40, blueprint: 104, fame: 166 },
    core: { x: 0, y: 0, w: 14, h: 24 },
    annexes: [],
  }),
};

/**
 * Every plan the office can show: the standard plan, grown sideways (up to 3 : 1) or along the
 * front (down to about 0.9 : 1), and the tall plan for phones.
 */
export const ALL_PLANS: readonly Plan[] = [
  PLANS.standard,
  ...SIDE_STEPS.map((n) => makePlan(grow(STANDARD, n, 0))),
  ...FRONT_STEPS.map((n) => makePlan(grow(STANDARD, 0, n))),
  PLANS.tall,
];

/** Width over height of a plan, including the window wall above the floor. */
export function planAspect(plan: Plan): number {
  return plan.floor.w / (plan.floor.h + WALL_TILES);
}

/**
 * The plan whose shape is closest to a screen of this size. With `current`, a plan only changes
 * once another fits clearly better, so dragging a window edge near the boundary doesn't flip
 * the office back and forth.
 */
export function planFor(width: number, height: number, current?: Plan): Plan {
  const aspect = width / Math.max(1, height);
  const off = (p: Plan) => Math.abs(Math.log(aspect / planAspect(p)));
  let best = PLANS.standard;
  for (const p of ALL_PLANS) if (off(p) < off(best)) best = p;
  if (current && off(current) - off(best) < 0.04) return current;
  return best;
}

const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/**
 * Where an agent sits, behind its desk. Core roles have a fixed desk; temp hires get desks in a
 * row in front of it. Three temps per role fit in every room; a fourth starts a row that the
 * shorter rooms can't hold.
 */
export function deskOf(plan: Plan, role: AgentRole, tempIndex = 0): Point {
  const r = plan.zones[ROLE_ZONE[role]].rect;
  const c = center(r);
  if (tempIndex === 0) return { x: c.x - 0.5, y: c.y - 0.4 };
  const i = tempIndex - 1;
  // Desks are 1.5 tiles wide; keep them off the glass partitions.
  const margin = 0.9;
  return {
    x: r.x + margin + (i % 3) * ((r.w - 2 * margin) / 2),
    y: c.y + 0.9 + Math.floor(i / 3) * 1.5,
  };
}

/** Spots in the break room, one per agent, so they don't stand on each other. */
export function breakSpot(plan: Plan, i: number): Point {
  const r = plan.zones.break.rect;
  return { x: r.x + 1 + (i % 3) * 1.2, y: r.y + 1.7 + Math.floor(i / 3) * 1.3 };
}

/** Folder slots in a zone, stacked in rows (the queue at reception, the owner's in-tray…). */
export function folderSlot(plan: Plan, zone: ZoneId, i: number): Point {
  const r = plan.zones[zone].rect;
  return { x: r.x + 0.8 + (i % 4) * 0.7, y: r.y + r.h - 0.9 - Math.floor(i / 4) * 0.6 };
}

/** A partition segment in world pixels, with its doorway gap (offsets along the segment). */
export type Wall = {
  x: number;
  y: number;
  len: number;
  horizontal: boolean;
  gap: [number, number];
};

/**
 * Rooms on the edge of the standard plan with a doorway into the annex beside them. The rest
 * keep a solid wall there, so furniture placed against the old outer wall stays clear.
 */
const ANNEX_DOORS: Record<AnnexSide, readonly ZoneId[] | 'all'> = {
  left: ['product', 'reception'],
  right: ['qa', 'review'],
  bottom: 'all',
};

/**
 * Glass partitions along every room edge that isn't the outer wall. Each has a doorway, except
 * edges facing an annex from rooms not listed in `ANNEX_DOORS` (gap `[0, 0]`).
 */
export function partitions(plan: Plan): Wall[] {
  const walls: Wall[] = [];
  const edge = (x: number, y: number, len: number, horizontal: boolean, open = true) => {
    const start = Math.floor(len / 2 - DOORWAY / 2);
    walls.push({ x, y, len, horizontal, gap: open ? [start, start + DOORWAY] : [0, 0] });
  };
  const c = plan.core;
  const door = (side: AnnexSide, id: ZoneId) => {
    const d = ANNEX_DOORS[side];
    return d === 'all' || d.includes(id);
  };
  for (const z of Object.values(plan.zones)) {
    const { x, y, w, h } = z.rect;
    if (y > 0) edge(x * TILE, y * TILE, w * TILE, true);
    if (y + h < plan.floor.h)
      edge(x * TILE, (y + h) * TILE - 2, w * TILE, true, y + h < c.y + c.h || door('bottom', z.id));
    if (x > 0) edge(x * TILE, y * TILE, h * TILE, false, x > c.x || door('left', z.id));
    if (x + w < plan.floor.w)
      edge((x + w) * TILE - 2, y * TILE, h * TILE, false, x + w < c.x + c.w || door('right', z.id));
  }
  return walls;
}

/** The part of the floor a piece of furniture stands on, in world pixels. */
export function footprint(f: { at: Point; w: number; foot: number }): Rect {
  return { x: f.at.x * TILE - f.w / 2, y: f.at.y * TILE - f.foot, w: f.w, h: f.foot };
}

/** Desks block the floor in front of the chair (world pixels); the seat itself stays free. */
export function deskFootprint(seat: Point): Rect {
  return { x: seat.x * TILE - 12, y: seat.y * TILE + 8, w: 24, h: 8 };
}

/** Every desk an agent could get: the core desk and three temp desks per role. */
export function allSeats(plan: Plan): Point[] {
  return (Object.keys(ROLE_ZONE) as AgentRole[]).flatMap((role) =>
    [0, 1, 2, 3].map((i) => deskOf(plan, role, i)),
  );
}

/** The floor under the owner's desk (world pixels). */
export function ownerDeskFoot(plan: Plan): Rect {
  return { x: plan.ownerDesk.x * TILE - 20, y: plan.ownerDesk.y * TILE + 2, w: 40, h: 10 };
}
