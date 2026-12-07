import type { AgentRole, Stage } from '@pixel-atelier/events';

/**
 * The office floor plan (office-view.md §1): the pipeline laid out as rooms, so a job's folder
 * physically moves through the office. Seen from above at a slight angle: the window wall runs
 * along the top, and coordinates are in floor tiles with (0,0) at the top-left of the floor.
 *
 * The office fills the window (S4-Q47–Q49): on wider or taller screens the standard plan
 * stretches, every room growing in proportion so the rooms keep their order, and the team
 * rooms fill up with staff desks. Wall-side furniture keeps to its wall. Phones get a tall plan
 * with the same rooms in two columns.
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
    case 'questions':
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
  | 'rack'
  | 'lamp'
  | 'cabinet'
  | 'tv'
  | 'arcade'
  | 'foosball'
  | 'pingpong'
  | 'beanbag'
  | 'vending'
  | 'aquarium'
  | 'armchair'
  | 'sidetable'
  | 'coatrack'
  | 'trophy'
  /** Drawn flat on the floor, under everything. */
  | 'rug';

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
  /** Stable across floor sizes, for things a stretched plan adds. */
  id?: string;
  /** A TV's players: the spots it is played or watched from. Its game runs only while one is taken. */
  players?: string[];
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

/** `standard`, `tall`, or the standard plan stretched to fit the screen (`standard-34x14`). */
export type PlanId = string;

/**
 * A desk for background staff in a team room. Some desks are empty. The desks nearest a team's
 * own desk double as temp desks: while a temp hire sits at or next to one, its staff member
 * steps out.
 */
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
  /** Each role's desks: the core desk, then three temp desks. */
  seats: Record<AgentRole, Point[]>;
  /** Extra desks in the team rooms when they are stretched; none in the designed plans. */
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

/** How a thing keeps its place when its room grows: by the near wall, or by the middle. */
type Anchor = 'start' | 'centre' | 'end';

type SpotSpec = Omit<Spot, 'feet'> & { feet: Point; window?: boolean; ax?: Anchor };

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
        ax: 'centre' as const,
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

type PlanSpec = {
  id: PlanId;
  floor: { w: number; h: number };
  rooms: Record<ZoneId, Rect>;
  doorX: number;
  lounge: Point;
  /** Hall plants, and hall spots (in floor tiles). */
  plants: Point[];
  spots: SpotSpec[];
  wall: WallHangings;
  /** Fill the team rooms' spare floor with staff desks. */
  staff: boolean;
};

const roomsAt = (o: Record<ZoneId, Point>): Record<ZoneId, Rect> =>
  Object.fromEntries(
    ZONE_IDS.map((id) => [id, { ...o[id], w: ZONE_SIZE[id].w, h: ZONE_SIZE[id].h }]),
  ) as Record<ZoneId, Rect>;

/** Which wall a room item keeps to: the near one, or the middle when it stands mid-room. */
function anchorOf(v: number, size: number): Anchor {
  if (v <= size * 0.4) return 'start';
  if (v >= size * 0.6) return 'end';
  return 'centre';
}

/** A position designed for a room of size `base`, in a room of size `size`. */
function place(v: number, base: number, size: number, a: Anchor = anchorOf(v, base)): number {
  if (a === 'start') return v;
  if (a === 'end') return size - (base - v);
  return size / 2 + (v - base / 2);
}

const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** The core desk (0) and temp desks (1–) in a room: see `deskOf`. */
function seatIn(r: Rect, tempIndex: number): Point {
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

/** Seat to seat along a row of desks, and row to row (tiles): one grid for every room. */
const DESK_GAP = 2;
const ROW_GAP = 1.5;

// ---------- filling stretched rooms ----------

type Decor = 'plant' | 'shelf' | 'cabinet' | 'lamp' | 'rack' | 'tv' | 'coatrack' | 'trophy';

/** Things with seats or a place to stand: a game corner, a ping-pong table, armchairs... */
type Feature =
  'gaming' | 'tv' | 'arcades' | 'foosball' | 'pingpong' | 'vending' | 'aquarium' | 'armchairs';

/**
 * How each room fills spare floor: features first (rest rooms only), then a sofa, then things
 * along the back wall and the side walls, cycled, nearest the corner first.
 */
const DECOR: Record<ZoneId, { features: Feature[]; back: Decor[]; side: Decor[]; sofa: boolean }> =
  {
    product: {
      features: [],
      back: ['shelf', 'plant', 'cabinet', 'lamp'],
      side: ['plant', 'lamp'],
      sofa: true,
    },
    architecture: {
      features: [],
      back: ['shelf', 'lamp', 'plant'],
      side: ['plant', 'cabinet'],
      sofa: true,
    },
    engineering: {
      features: [],
      back: ['cabinet', 'plant', 'shelf', 'lamp'],
      side: ['plant', 'lamp'],
      sofa: true,
    },
    qa: {
      features: [],
      back: ['cabinet', 'lamp', 'plant'],
      side: ['plant', 'cabinet'],
      sofa: true,
    },
    break: {
      features: ['gaming', 'tv', 'arcades', 'vending', 'foosball'],
      back: ['plant', 'lamp'],
      side: ['plant', 'lamp'],
      sofa: true,
    },
    review: {
      features: [],
      back: ['shelf', 'plant', 'lamp'],
      side: ['plant', 'cabinet'],
      sofa: true,
    },
    reception: {
      features: ['aquarium', 'armchairs'],
      back: ['plant', 'coatrack', 'lamp'],
      side: ['plant', 'lamp'],
      sofa: true,
    },
    owner: {
      features: ['tv', 'armchairs'],
      back: ['trophy', 'shelf', 'lamp'],
      side: ['plant', 'coatrack'],
      sofa: true,
    },
    ops: { features: [], back: ['rack', 'cabinet'], side: ['rack', 'plant'], sofa: false },
  };

/** What the hall gets either side of the lounge, nearest first, before its sofa corners. */
const HALL_FEATURES: Feature[] = [
  'gaming',
  'pingpong',
  'arcades',
  'foosball',
  'vending',
  'aquarium',
];

function decor(kind: Decor, at: Point, seed: number): Furniture {
  switch (kind) {
    case 'plant':
      return plant(at.x, at.y);
    case 'shelf':
      return shelf(at.x, at.y, 1 + (seed % 3));
    case 'cabinet':
      return { kind: 'cabinet', at, w: 12, h: 18, foot: 5 };
    case 'lamp':
      return { kind: 'lamp', at, w: 8, h: 22, foot: 3 };
    case 'rack':
      return { kind: 'rack', at, w: 14, h: 28, foot: 8 };
    case 'tv':
      return { kind: 'tv', at, w: 30, h: 22, foot: 6 };
    case 'coatrack':
      return { kind: 'coatrack', at, w: 10, h: 24, foot: 3 };
    case 'trophy':
      return { kind: 'trophy', at, w: 18, h: 26, foot: 6 };
  }
}

/** The tiles a piece of furniture covers, art and all. */
const box = (f: Furniture): Rect => ({
  x: f.at.x - f.w / 32,
  y: f.at.y - f.h / 16,
  w: f.w / 16,
  h: f.h / 16,
});

/** Furniture that goes together, its spots, and floor that must stay free to reach them. */
type Group = { furniture: Furniture[]; spots: SpotSpec[]; reserve: Rect[] };

const standAt = (
  id: string,
  x: number,
  y: number,
  facing: 'front' | 'back',
  stay: [number, number],
  group?: string,
): SpotSpec => ({
  ...stand(id, x, y, stay, 6, group === undefined ? {} : { group }),
  facing,
});
const sitAt = (
  id: string,
  x: number,
  y: number,
  group: string,
  facing: 'front' | 'back',
): SpotSpec => ({
  ...seat(id, x, y, group, [20, 45]),
  facing,
  // Seats sit up to 0.3 tiles (5px) behind the base of a sofa, armchair or beanbag.
  zBias: 8,
});

/** A sofa with two seats on it, facing the room. Only its base blocks the floor. */
function sofaGroup(id: string, at: Point, variant: number): Group {
  return {
    furniture: [{ kind: 'sofa', at, w: 40, h: 16, foot: 4, variant }],
    spots: [-0.65, 0.65].map((dx, i) =>
      sitAt(`${id}-${String(i + 1)}`, at.x + dx, at.y - 0.3, id, 'front'),
    ),
    reserve: [{ x: at.x - 1.25, y: at.y - 1.5, w: 2.5, h: 0.5 }],
  };
}

/** A feature anchored at `at` (the bottom centre of its main piece). */
function featureGroup(kind: Feature, id: string, at: Point, seed: number): Group {
  const { x, y } = at;
  switch (kind) {
    case 'gaming':
      // A TV and console with two beanbags in front, on a rug; players sit facing the screen.
      return {
        furniture: [
          { kind: 'rug', at: { x, y: y + 1.6 }, w: 60, h: 28, foot: 0, variant: seed },
          { kind: 'tv', at, w: 30, h: 22, foot: 6, players: [`${id}-1`, `${id}-2`] },
          ...[-0.9, 0.9].map((dx, i): Furniture => ({
            kind: 'beanbag',
            at: { x: x + dx, y: y + 1.2 },
            w: 14,
            h: 10,
            foot: 3,
            variant: seed + i,
          })),
        ],
        spots: [-0.9, 0.9].map((dx, i) =>
          sitAt(`${id}-${String(i + 1)}`, x + dx, y + 0.95, id, 'back'),
        ),
        reserve: [{ x: x - 1.6, y, w: 3.2, h: 0.55 }],
      };
    case 'arcades':
      return {
        furniture: [-0.55, 0.55].map((dx, i): Furniture => ({
          kind: 'arcade',
          at: { x: x + dx, y },
          w: 14,
          h: 28,
          foot: 8,
          variant: seed + i,
        })),
        spots: [-0.55, 0.55].map((dx, i) =>
          standAt(`${id}-${String(i + 1)}`, x + dx, y + 0.45, 'back', [12, 30], id),
        ),
        reserve: [{ x: x - 1.1, y, w: 2.2, h: 1 }],
      };
    case 'foosball':
      return {
        furniture: [{ kind: 'foosball', at, w: 32, h: 18, foot: 8 }],
        spots: [-1.35, 1.35].map((dx, i) =>
          standAt(`${id}-${String(i + 1)}`, x + dx, y - 0.25, 'front', [15, 30], id),
        ),
        reserve: [{ x: x - 1.9, y: y - 1.2, w: 3.8, h: 1.4 }],
      };
    case 'pingpong':
      return {
        furniture: [{ kind: 'pingpong', at, w: 40, h: 22, foot: 10 }],
        spots: [-1.65, 1.65].map((dx, i) =>
          standAt(`${id}-${String(i + 1)}`, x + dx, y - 0.35, 'front', [15, 30], id),
        ),
        reserve: [{ x: x - 2.2, y: y - 1.4, w: 4.4, h: 1.6 }],
      };
    case 'tv':
      // A TV on its own, where there's no room for the beanbags: people stand and watch.
      return {
        furniture: [{ kind: 'tv', at, w: 30, h: 22, foot: 6, players: [id] }],
        spots: [standAt(id, x, y + 0.5, 'back', [10, 25])],
        reserve: [{ x: x - 1, y, w: 2, h: 0.9 }],
      };
    case 'vending':
      return {
        furniture: [{ kind: 'vending', at, w: 16, h: 28, foot: 8 }],
        spots: [standAt(id, x, y + 0.45, 'back', [4, 8])],
        reserve: [{ x: x - 0.6, y, w: 1.2, h: 0.9 }],
      };
    case 'aquarium':
      return {
        furniture: [{ kind: 'aquarium', at, w: 30, h: 22, foot: 6 }],
        spots: [standAt(id, x, y + 0.45, 'back', [8, 16])],
        reserve: [{ x: x - 1, y, w: 2, h: 0.9 }],
      };
    case 'armchairs':
      return {
        furniture: [
          { kind: 'sidetable', at, w: 10, h: 12, foot: 4 },
          ...[-0.95, 0.95].map((dx, i): Furniture => ({
            kind: 'armchair',
            at: { x: x + dx, y },
            w: 16,
            h: 16,
            foot: 4,
            variant: seed + i,
          })),
        ],
        spots: [-0.95, 0.95].map((dx, i) =>
          sitAt(`${id}-${String(i + 1)}`, x + dx, y - 0.3, id, 'front'),
        ),
        reserve: [{ x: x - 1.5, y: y - 1.5, w: 3, h: 0.5 }],
      };
  }
}

const steps = (from: number, to: number, step = 0.25): number[] => {
  const out: number[] = [];
  if (from <= to) for (let v = from; v <= to + 1e-9; v += step) out.push(v);
  else for (let v = from; v >= to - 1e-9; v -= step) out.push(v);
  return out;
};

function makePlan(p: PlanSpec): Plan {
  const zones = Object.fromEntries(
    ZONE_IDS.map((id) => [
      id,
      { id, label: ZONE_LABEL[id], rect: p.rooms[id], floor: ZONE_SIZE[id].floor },
    ]),
  ) as Record<ZoneId, Zone>;
  const furniture: Furniture[] = [];
  const spots: Spot[] = [];
  for (const id of ZONE_IDS) {
    const r = p.rooms[id];
    const base = ZONE_SIZE[id];
    const kit = ROOM_KIT[id];
    for (const f of kit.furniture) {
      const at = { x: r.x + place(f.at.x, base.w, r.w), y: r.y + place(f.at.y, base.h, r.h) };
      furniture.push({ ...f, at });
    }
    for (const { window, ax, ...s } of kit.spots) {
      if (window && r.y > 0) continue;
      const feet = {
        x: r.x + place(s.feet.x, base.w, r.w, ax),
        y: r.y + place(s.feet.y, base.h, r.h),
      };
      spots.push({ ...s, feet });
    }
  }
  // The hall lounge: three chairs behind a meeting table, on a rug.
  const l = p.lounge;
  for (const f of loungeFurniture()) {
    furniture.push({ ...f, at: { x: l.x + f.at.x, y: l.y + f.at.y } });
  }
  [-1.4, 0, 1.4].forEach((dx, i) => {
    spots.push(seat(`lounge-${String(i + 1)}`, l.x + dx, l.y - 0.05, 'lounge', [15, 30]));
  });
  for (const at of p.plants) furniture.push(plant(at.x, at.y));
  for (const s of p.spots) {
    if (s.window && s.feet.y >= 1.5) continue;
    // Plan-building hints don't belong in the finished spot.
    const spot: SpotSpec = { ...s };
    delete spot.window;
    delete spot.ax;
    spots.push(spot);
  }
  const seats = {} as Record<AgentRole, Point[]>;
  for (const role of Object.keys(ROLE_ZONE) as AgentRole[]) {
    const r = p.rooms[ROLE_ZONE[role]];
    seats[role] = [0, 1, 2, 3].map((i) => seatIn(r, i));
    // A stretched room's team desk sits on its desk grid (see `deskColumn`).
    if (p.staff)
      seats[role][0] = { x: r.x + r.w / 2 + deskColumn(ROLE_ZONE[role]), y: r.y + r.h / 2 - 0.4 };
  }
  const owner = p.rooms.owner;
  const ob = ZONE_SIZE.owner;
  // In a stretched office the desk keeps to the left, leaving the right for a TV and armchairs.
  const ownerDesk = {
    x: owner.x + place(OWNER_DESK_AT.x, ob.w, owner.w, p.staff ? 'start' : undefined),
    y: owner.y + place(OWNER_DESK_AT.y, ob.h, owner.h),
  };
  const staffDesks: StaffDesk[] = [];
  if (p.staff) {
    // Stretched rooms get staff desks, sofas, games and wall furniture: see `grownAt`.
    const extra = grownAt(p.floor.w, p.floor.h);
    furniture.push(...extra.furniture);
    spots.push(...extra.spots);
    for (const role of Object.keys(ROLE_ZONE) as AgentRole[]) {
      const desks = extra.desks.get(ROLE_ZONE[role]) ?? [];
      // A room with fewer than three spare desks keeps the designed temp row and no staff.
      if (desks.length < 3) continue;
      staffDesks.push(...desks);
      const core = seats[role][0] ?? seatIn(p.rooms[ROLE_ZONE[role]], 0);
      const d = (q: Point) => Math.hypot(q.x - core.x, (q.y - core.y) * 1.5);
      const near = desks.map((s) => s.seat).sort((a, b) => d(a) - d(b) || a.y - b.y || a.x - b.x);
      // Temps take the three desks nearest the team's own.
      seats[role] = [core, ...near.slice(0, 3)];
    }
  }
  return {
    id: p.id,
    floor: p.floor,
    zones,
    door: { x: p.doorX, y: p.floor.h },
    ownerDesk,
    lounge: p.lounge,
    furniture,
    spots,
    wall: p.wall,
    seats,
    staffDesks,
  };
}

/** The lounge's chairs and meeting table, around its centre. */
const loungeFurniture = (): Furniture[] => [
  ...[-1.4, 0, 1.4].map((dx): Furniture => ({
    kind: 'chair',
    at: { x: dx, y: -0.3 },
    w: 14,
    h: 10,
    foot: 0,
  })),
  { kind: 'meeting', at: { x: 0, y: 0.7 }, w: 52, h: 12, foot: 8 },
];

/**
 * The standard plan stretched to `w`×`h` tiles: every room grows in proportion (see `axisOf`),
 * so the rooms keep their order and neighbours, and the team rooms fill up with staff desks.
 */
function stretch(base: PlanSpec, w: number, h: number): PlanSpec {
  const axes = planAxes();
  const gx = gapsAt(axes.x, w);
  const gy = gapsAt(axes.y, h);
  const X = (v: number) => value(linAt(axes.x, v), gx);
  const Y = (v: number) => value(linAt(axes.y, v), gy);
  const pt = (q: Point): Point => ({ x: X(q.x), y: Y(q.y) });
  const stretched = Object.fromEntries(
    Object.entries(base.rooms).map(([id, r]) => {
      const x = X(r.x);
      const y = Y(r.y);
      return [id, { x, y, w: X(r.x + r.w) - x, h: Y(r.y + r.h) - y }];
    }),
  ) as Record<ZoneId, Rect>;
  const px = (v: number) => Math.round(X(v / TILE) * TILE);
  const wall = base.wall;
  const rec = stretched.reception;
  return {
    ...base,
    id: `${base.id}-${String(w)}x${String(h)}`,
    floor: { w, h },
    rooms: stretched,
    doorX: rec.x + rec.w / 2,
    lounge: pt(base.lounge),
    plants: base.plants.map(pt),
    spots: base.spots.map((sp) => ({
      ...sp,
      feet: sp.window ? { ...sp.feet, x: X(sp.feet.x) } : pt(sp.feet),
    })),
    wall: {
      clock: px(wall.clock),
      tv: px(wall.tv),
      fame: px(wall.fame),
      ...(wall.whiteboard === undefined ? {} : { whiteboard: px(wall.whiteboard) }),
      ...(wall.blueprint === undefined ? {} : { blueprint: px(wall.blueprint) }),
    },
    staff: true,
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
  rooms: roomsAt({
    product: { x: 0, y: 0 },
    architecture: { x: 6, y: 0 },
    engineering: { x: 11, y: 0 },
    qa: { x: 17, y: 0 },
    break: { x: 0, y: 5 },
    review: { x: 17, y: 6 },
    reception: { x: 0, y: 10 },
    owner: { x: 7, y: 10 },
    ops: { x: 17, y: 10 },
  }),
  doorX: 3,
  lounge: { x: 11, y: 8.2 },
  plants: [
    { x: 6.5, y: 6.9 },
    { x: 16.4, y: 9.7 },
  ],
  spots: [...hallPair({ x: 7.5, y: 9.4 }, { x: 8.4, y: 9.6 }), hallSpot(14.6, 5.9)],
  wall: { whiteboard: 14, clock: 121, blueprint: 146, tv: 198, fame: 288 },
  staff: false,
};

/** The biggest floor the standard plan stretches to, in tiles. */
const MAX_FLOOR = { w: 64, h: 30 };
/** Art pixels are never drawn bigger than this, so big screens get more office, not bigger people. */
const MAX_ZOOM = 4;
/** Below this width-to-height ratio the screen gets the tall plan (phones). */
const TALL_BELOW = 0.65;

// ---------- stretched plans that only ever gain things ----------
//
// A stretched plan's desks, sofas, games and wall furniture are slots: each is pinned to a wall
// or the middle of its room (or to the lounge, in the hall) and comes from one fixed list per
// room. A slot shows on a floor when it fits there and would still fit on every bigger floor,
// clear of the room's own things and of every slot before it in the list, shown or not. So a
// bigger floor only ever adds things, and a smaller one only takes them away. The list is
// made once: the layout of a 41×16 floor first (the base), then what fits as floors get
// smaller or bigger.

/** The base layout's floor, then the floors the list grows from (smallest first). */
const BASE_FLOOR = { w: 41, h: 16 };
const GROW_W = [24, 28, 32, 36, 41, 46, 52, 58, 64];
const GROW_H = [14, 15, 16, 18, 20, 24, 30];

/**
 * One axis of the standard plan: the gaps between its room edges, and their widths in tiles on
 * a floor of each size. Each extra tile goes to the gap furthest behind its share (room edges
 * scaled and rounded), so no gap, and no room, ever gets smaller as the floor grows. On the base
 * floor (`exact` tiles) every gap is exactly its share.
 */
type Axis = { edges: number[]; gaps: Map<number, number[]>; min: number; max: number };

function axisOf(edges: number[], min: number, max: number, exact: number): Axis {
  const e = [...new Set(edges)].sort((a, b) => a - b);
  const base = e.slice(1).map((v, k) => v - (e[k] ?? 0));
  const shareOf = (t: number) => {
    const to = e.map((v) => Math.round((v * t) / min));
    return base.map((_, k) => (to[k + 1] ?? 0) - (to[k] ?? 0));
  };
  const target = shareOf(exact);
  const reachable = target.every((v, k) => v >= (base[k] ?? 0));
  const gaps = new Map<number, number[]>([[min, base]]);
  let cur = base;
  for (let t = min + 1; t <= max; t++) {
    const want = shareOf(t);
    // On the way to the base floor, only gaps still short of their base width may grow.
    const open = (k: number) => t > exact || !reachable || (cur[k] ?? 0) < (target[k] ?? 0);
    const behind = (k: number) => (want[k] ?? 0) - (cur[k] ?? 0);
    const prefer = (k: number) => (base[k] ?? 0) / ((cur[k] ?? 0) + 0.5);
    let best = -1;
    for (let k = 0; k < cur.length; k++) {
      if (!open(k)) continue;
      const d = best < 0 ? 1 : behind(k) - behind(best);
      if (d > 0 || (d === 0 && prefer(k) > prefer(best))) best = k;
    }
    cur = cur.map((v, k) => (k === best ? v + 1 : v));
    gaps.set(t, cur);
  }
  return { edges: e, gaps, min, max };
}

const gapsAt = (a: Axis, size: number): number[] =>
  a.gaps.get(Math.max(a.min, Math.min(a.max, Math.floor(size)))) ?? [];

let axes: { x: Axis; y: Axis } | undefined;
function planAxes(): { x: Axis; y: Axis } {
  const rooms = Object.values(STANDARD.rooms);
  axes ??= {
    x: axisOf(
      [0, STANDARD.floor.w, ...rooms.flatMap((r) => [r.x, r.x + r.w])],
      STANDARD.floor.w,
      MAX_FLOOR.w,
      BASE_FLOOR.w,
    ),
    y: axisOf(
      [0, STANDARD.floor.h, ...rooms.flatMap((r) => [r.y, r.y + r.h])],
      STANDARD.floor.h,
      MAX_FLOOR.h,
      BASE_FLOOR.h,
    ),
  };
  return axes;
}

/** A position on a growing floor: `d` tiles plus a share `c[k]` of each gap's width. */
type Lin = { c: number[]; d: number };
type LPoint = { x: Lin; y: Lin };

/** Where position `v` of the standard plan goes: the gaps before it, and its share of its own. */
function linAt(a: Axis, v: number): Lin {
  const c = a.edges.slice(1).map((b, k) => {
    const s = a.edges[k] ?? 0;
    return v >= b ? 1 : v <= s ? 0 : (v - s) / (b - s);
  });
  return { c, d: 0 };
}
/** Where floor position `v` (on a floor with these gaps) goes as the floor grows: its share of its gap. */
function linFrom(a: Axis, gaps: number[], v: number): Lin {
  let start = 0;
  for (let k = 0; k < gaps.length; k++) {
    const w = gaps[k] ?? 0;
    if (v <= start + w || k === gaps.length - 1) {
      const t = Math.min(1, Math.max(0, (v - start) / w));
      return { c: gaps.map((_, j) => (j < k ? 1 : j === k ? t : 0)), d: 0 };
    }
    start += w;
  }
  return { c: gaps.map(() => 0), d: v };
}
const shift = (l: Lin, d: number): Lin => ({ c: l.c, d: l.d + d });
const midway = (a: Lin, b: Lin): Lin => ({
  c: a.c.map((v, k) => (v + (b.c[k] ?? 0)) / 2),
  d: (a.d + b.d) / 2,
});
function value(l: Lin, gaps: number[]): number {
  let v = l.d;
  for (let k = 0; k < l.c.length; k++) v += (l.c[k] ?? 0) * (gaps[k] ?? 0);
  return v;
}

/** A floor size, its gaps, and the gaps of the biggest floor. */
type Size = { w: number; h: number; gx: number[]; gy: number[]; mx: number[]; my: number[] };

const sizes = new Map<string, Size>();
function sizeOf(w: number, h: number): Size {
  const key = `${String(w)}x${String(h)}`;
  let s = sizes.get(key);
  if (!s) {
    const a = planAxes();
    s = {
      w,
      h,
      gx: gapsAt(a.x, w),
      gy: gapsAt(a.y, h),
      mx: gapsAt(a.x, a.x.max),
      my: gapsAt(a.y, a.y.max),
    };
    sizes.set(key, s);
  }
  return s;
}

/** The least and most `b − a` is on this floor or any bigger one (each gap only grows). */
function spread(a: Lin, b: Lin, now: number[], most: number[]): [number, number] {
  let lo = b.d - a.d;
  let hi = lo;
  for (let k = 0; k < now.length; k++) {
    const c = (b.c[k] ?? 0) - (a.c[k] ?? 0);
    if (c > 0) {
      lo += c * (now[k] ?? 0);
      hi += c * (most[k] ?? 0);
    } else if (c < 0) {
      lo += c * (most[k] ?? 0);
      hi += c * (now[k] ?? 0);
    }
  }
  return [lo, hi];
}

/** A rectangle on a growing floor. */
type Area = { x0: Lin; x1: Lin; y0: Lin; y1: Lin };

const EPS = 1e-6;

/** Whether `a`, kept `gap` tiles off, overlaps `b` on this floor or could on a bigger one. */
function mayHit(a: Area, b: Area, gap: number, s: Size): boolean {
  return (
    spread(a.x0, b.x1, s.gx, s.mx)[1] > EPS - gap &&
    spread(b.x0, a.x1, s.gx, s.mx)[1] > EPS - gap &&
    spread(a.y0, b.y1, s.gy, s.my)[1] > EPS - gap &&
    spread(b.y0, a.y1, s.gy, s.my)[1] > EPS - gap
  );
}

/** Whether `a` is inside `r` on this floor and every bigger one. */
function staysIn(a: Area, r: Area, s: Size): boolean {
  return (
    spread(r.x0, a.x0, s.gx, s.mx)[0] >= -EPS &&
    spread(a.x1, r.x1, s.gx, s.mx)[0] >= -EPS &&
    spread(r.y0, a.y0, s.gy, s.my)[0] >= -EPS &&
    spread(a.y1, r.y1, s.gy, s.my)[0] >= -EPS
  );
}

const boxAt = (p: LPoint, r: Rect): Area => ({
  x0: shift(p.x, r.x),
  x1: shift(p.x, r.x + r.w),
  y0: shift(p.y, r.y),
  y1: shift(p.y, r.y + r.h),
});
const inset = (a: Area, l: number, t: number, r: number, b: number): Area => ({
  x0: shift(a.x0, l),
  x1: shift(a.x1, -r),
  y0: shift(a.y0, t),
  y1: shift(a.y1, -b),
});
const outset = (a: Area, d: number): Area => inset(a, -d, -d, -d, -d);

function roomArea(r: Rect): Area {
  const a = planAxes();
  return {
    x0: linAt(a.x, r.x),
    x1: linAt(a.x, r.x + r.w),
    y0: linAt(a.y, r.y),
    y1: linAt(a.y, r.y + r.h),
  };
}

/** Position `v` of a room `size` wide, pinned to its near wall or its middle (see `place`). */
function pin(lo: Lin, hi: Lin, v: number, size: number, a: Anchor = anchorOf(v, size)): Lin {
  if (a === 'start') return shift(lo, v);
  if (a === 'end') return shift(hi, v - size);
  return shift(midway(lo, hi), v - size / 2);
}

/** The floor just inside each doorway of a room (`r` in the standard plan), which stays clear. */
function doorAreas(r: Rect, R: Area): Area[] {
  const cx = midway(R.x0, R.x1);
  const cy = midway(R.y0, R.y1);
  const doors: Area[] = [];
  const across = (y0: Lin, y1: Lin): Area => ({ x0: shift(cx, -1.1), x1: shift(cx, 1.1), y0, y1 });
  const along = (x0: Lin, x1: Lin): Area => ({ x0, x1, y0: shift(cy, -1.3), y1: shift(cy, 1.3) });
  if (r.y > 0) doors.push(across(R.y0, shift(R.y0, 0.8)));
  if (r.y + r.h < STANDARD.floor.h) doors.push(across(shift(R.y1, -1), R.y1));
  if (r.x > 0) doors.push(along(R.x0, shift(R.x0, 0.8)));
  if (r.x + r.w < STANDARD.floor.w) doors.push(along(shift(R.x1, -0.8), R.x1));
  return doors;
}

/** A desk at this seat with its person: head above the seat, desk below it. */
const DESK_BODY: Rect = { x: -0.8, y: -1, w: 1.6, h: 2 };
const ORIGIN: Point = { x: 0, y: 0 };

/** A desk or a group of furniture, pinned to the floor. */
type Slot = {
  key: string;
  /** The smallest floor it shows on (the base layout's slots show wherever they fit). */
  from: { w: number; h: number };
  at: LPoint;
  /** Its furniture and spots, around `at`. */
  group: Group;
  /** Kept clear of earlier slots, by `gap` tiles. */
  probe: { a: Area; gap: number }[];
  /** Kept clear of the room's own things. */
  keep: { a: Area; gap: number }[];
  /** What later slots keep clear of. */
  solid: Area[];
  /** What stays inside the room. */
  inside: Area[];
  desk?: StaffDesk;
  /**
   * No floor narrower or shorter than this shows it (it may need bigger still); null when no
   * floor does. Set once it is in its space's list.
   */
  least?: { w: number; h: number } | null;
};

/** A room (or the hall): its floor, the things that are always there, and its slots. */
type Space = {
  bounds: Area;
  fixed: Area[];
  /** Staff desks keep to their own part of the room, clear of these. */
  deskBounds: Area;
  deskFixed: Area[];
  slots: Slot[];
};

/** Whether the slot at `i` in a space shows on a floor of this size (see the section comment). */
function holds(sp: Space, slot: Slot, i: number, s: Size): boolean {
  if (slot.from.w > s.w || slot.from.h > s.h) return false;
  const desk = slot.desk !== undefined;
  const bounds = desk ? sp.deskBounds : sp.bounds;
  if (!slot.inside.every((a) => staysIn(a, bounds, s))) return false;
  const fixed = desk ? sp.deskFixed : sp.fixed;
  if (slot.keep.some((p) => fixed.some((k) => mayHit(p.a, k, p.gap, s)))) return false;
  for (let j = 0; j < i; j++) {
    const o = sp.slots[j];
    // Desks share one grid, so they never clash with each other; nor does anything with a slot
    // no floor shows.
    if (!o || (desk && o.desk) || o.least === null) continue;
    // Only floors that could show the earlier slot matter.
    const t = o.least ? sizeOf(Math.max(s.w, o.least.w), Math.max(s.h, o.least.h)) : s;
    if (slot.probe.some((p) => o.solid.some((k) => mayHit(p.a, k, p.gap, t)))) return false;
  }
  return true;
}

/**
 * The smallest floor width that shows the slot at `i` (on the tallest floor), and the smallest
 * height (on the widest); null if even the biggest floor doesn't. Every floor that shows it is
 * at least this big, since what shows on a floor shows on every bigger one.
 */
function leastFloor(sp: Space, slot: Slot, i: number): { w: number; h: number } | null {
  const { w: W, h: H } = MAX_FLOOR;
  const first = (lo: number, hi: number, ok: (v: number) => boolean): number => {
    while (lo < hi) {
      const m = Math.floor((lo + hi) / 2);
      if (ok(m)) hi = m;
      else lo = m + 1;
    }
    return lo;
  };
  if (!holds(sp, slot, i, sizeOf(W, H))) return null;
  return {
    w: first(STANDARD.floor.w, W, (w) => holds(sp, slot, i, sizeOf(w, H))),
    h: first(STANDARD.floor.h, H, (h) => holds(sp, slot, i, sizeOf(W, h))),
  };
}

function groupSlot(key: string, at: LPoint, g: Group, from: { w: number; h: number }): Slot {
  const things = g.furniture.map((f) => ({ f, a: boxAt(at, box(f)) }));
  const reserve = g.reserve.map((r) => boxAt(at, r));
  // Rugs only need to stay off other things, not keep a walking gap; nor does the floor kept
  // free to stand on.
  const probe = [
    ...things.map(({ f, a }) => ({ a, gap: f.kind === 'rug' ? 0.05 : 0.3 })),
    ...reserve.map((a) => ({ a, gap: 0.05 })),
  ];
  const feet = g.spots.map((q) => boxAt(at, { ...q.feet, w: 0, h: 0 }));
  return {
    key,
    from,
    at,
    group: g,
    probe,
    keep: probe,
    solid: [...things.map((t) => t.a), ...reserve],
    inside: [...things.map((t) => t.a), ...reserve, ...feet],
  };
}

/** A small stable hash, so staff desks keep who sits at them. */
function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function deskSlot(key: string, at: LPoint, from: { w: number; h: number }): Slot {
  const body = boxAt(at, DESK_BODY);
  const around = outset(body, 0.25);
  return {
    key,
    from,
    at,
    group: { furniture: [], spots: [], reserve: [] },
    probe: [{ a: around, gap: 0.3 }],
    keep: [{ a: body, gap: 0 }],
    solid: [around],
    // Inside the room: head below the name plate.
    inside: [boxAt(at, { x: -0.75, y: 0, w: 1.5, h: 1 })],
    // About four in five desks have someone at them.
    desk: { id: key, seat: ORIGIN, staffed: hashOf(key) % 5 !== 0 },
  };
}

/** A group's things around its anchor (with the gap each keeps), and what stays in the room. */
function around(g: Group): { things: { r: Rect; gap: number }[]; inside: Rect[] } {
  const things = [
    ...g.furniture.map((f) => ({ r: box(f), gap: f.kind === 'rug' ? 0.05 : 0.3 })),
    ...g.reserve.map((r) => ({ r, gap: 0.05 })),
  ];
  const inside = [...things.map((t) => t.r), ...g.spots.map((q) => ({ ...q.feet, w: 0, h: 0 }))];
  return { things, inside };
}

/** A desk's body and the floor around it (see `deskSlot`), and what stays in the room. */
const DESK_THINGS = [
  { r: DESK_BODY, gap: 0 },
  { r: { x: -1.05, y: -1.25, w: 2.1, h: 2.5 }, gap: 0.3 },
];
const DESK_INSIDE: Rect[] = [{ x: -0.75, y: 0, w: 1.5, h: 1 }];

/** A rectangle on one floor: left, right, top, bottom. */
type Box4 = [number, number, number, number];
const hits4 = (a: Box4, b: Box4, gap: number): boolean =>
  a[0] - gap < b[1] - EPS &&
  b[0] < a[1] + gap - EPS &&
  a[2] - gap < b[3] - EPS &&
  b[2] < a[3] + gap - EPS;

/** Adds slots to a space for one floor size, if they show there and on every bigger floor. */
class Dresser {
  /** The room's things and the slots showing here, on this floor: a quick first check. */
  private readonly fixedNow: Box4[];
  private readonly deskFixedNow: Box4[];
  private readonly boundsNow: Box4;
  private readonly deskBoundsNow: Box4;
  private readonly solidNow: { b: Box4; desk: boolean }[] = [];
  constructor(
    readonly sp: Space,
    readonly size: Size,
    readonly from: { w: number; h: number },
  ) {
    this.fixedNow = sp.fixed.map((a) => this.now(a));
    this.deskFixedNow = sp.deskFixed.map((a) => this.now(a));
    this.boundsNow = this.now(sp.bounds);
    this.deskBoundsNow = this.now(sp.deskBounds);
    for (const o of sp.slots) this.remember(o);
  }
  private now(a: Area): Box4 {
    const { gx, gy } = this.size;
    return [value(a.x0, gx), value(a.x1, gx), value(a.y0, gy), value(a.y1, gy)];
  }
  private remember(o: Slot): void {
    // Only slots that need no bigger floor than this one block here for sure.
    if (!o.least || o.least.w > this.size.w || o.least.h > this.size.h) return;
    for (const a of o.solid) this.solidNow.push({ b: this.now(a), desk: o.desk !== undefined });
  }
  /**
   * Whether things around `o` (this floor's tiles) already overlap something here, or poke out
   * of the room, so `holds` would say no: a quick first check before the full one.
   */
  blocked(o: Point, things: { r: Rect; gap: number }[], inside: Rect[], desk = false): boolean {
    const B = desk ? this.deskBoundsNow : this.boundsNow;
    for (const r of inside) {
      const x = o.x + r.x;
      const y = o.y + r.y;
      if (x < B[0] - EPS || x + r.w > B[1] + EPS || y < B[2] - EPS || y + r.h > B[3] + EPS)
        return true;
    }
    const fixed = desk ? this.deskFixedNow : this.fixedNow;
    for (const [i, { r, gap }] of things.entries()) {
      const b: Box4 = [o.x + r.x, o.x + r.x + r.w, o.y + r.y, o.y + r.y + r.h];
      // A desk keeps its body off the room's things, and its surroundings off other slots.
      if ((!desk || i === 0) && fixed.some((k) => hits4(b, k, desk ? 0 : gap))) return true;
      if ((!desk || i === 1) && this.solidNow.some((q) => !(desk && q.desk) && hits4(b, q.b, gap)))
        return true;
    }
    return false;
  }
  has(key: string): boolean {
    return this.sp.slots.some((s) => s.key === key);
  }
  count(prefix: string): number {
    return this.sp.slots.filter((s) => s.key.startsWith(prefix)).length;
  }
  add(slot: Slot): boolean {
    const i = this.sp.slots.length;
    if (!holds(this.sp, slot, i, this.size)) return false;
    slot.least = leastFloor(this.sp, slot, i);
    this.sp.slots.push(slot);
    this.remember(slot);
    return true;
  }
  /** A group at the first of `at` where it fits. */
  group(key: string, g: Group, at: Point[], pinned: (q: Point) => LPoint): Slot | null {
    const { things, inside } = around(g);
    for (const o of at) {
      if (this.blocked(o, things, inside)) continue;
      const slot = groupSlot(key, pinned(o), g, this.from);
      if (this.add(slot)) return slot;
    }
    return null;
  }
  /**
   * Things along a line, cycling through `kinds`, each where it first fits and at least
   * `spacing` tiles from the others on the line.
   */
  line(
    line: string,
    points: Point[],
    pinned: (q: Point) => LPoint,
    kinds: Decor[],
    seed: number,
    spacing = 0,
  ): void {
    const on = this.sp.slots
      .filter((s) => s.key.startsWith(`${line}:`))
      .map((s) => ({ x: value(s.at.x, this.size.gx), y: value(s.at.y, this.size.gy) }));
    let n = 0;
    for (const p of points) {
      if (on.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < spacing)) continue;
      const at = pinned(p);
      // The next kind in turn, or the one after it if that doesn't fit here.
      for (let k = 0; k < kinds.length; k++) {
        const f = decor(kinds[(n + k) % kinds.length] ?? 'plant', ORIGIN, seed + n);
        const key = `${line}:${String(this.sp.slots.length)}`;
        const g = { furniture: [f], spots: [], reserve: [] };
        const { things, inside } = around(g);
        if (this.blocked(p, things, inside) || !this.add(groupSlot(key, at, g, this.from)))
          continue;
        on.push(p);
        n += k + 1;
        break;
      }
    }
  }
}

/** A room's space: its floor and what is always in it (kit, doorways, folders, the team desk). */
function roomSpace(id: ZoneId, column = deskColumn(id)): Space {
  const r = STANDARD.rooms[id];
  const R = roomArea(r);
  const base = ZONE_SIZE[id];
  const P = (q: Point, a?: Anchor): LPoint => ({
    x: pin(R.x0, R.x1, q.x, base.w, a),
    y: pin(R.y0, R.y1, q.y, base.h),
  });
  const kit = ROOM_KIT[id];
  // The doorways, and the corner along the bottom-left wall where folders queue.
  const doors = [
    ...doorAreas(r, R),
    { x0: shift(R.x0, 0.3), x1: shift(R.x0, 3.2), y0: shift(R.y1, -1.3), y1: R.y1 },
  ];
  const deskFixed = [...doors];
  const fixed = [
    ...doors,
    // The name plate in the top-left corner.
    {
      x0: R.x0,
      x1: shift(R.x0, (ZONE_LABEL[id].length * 4 + 12) / 16),
      y0: R.y0,
      y1: shift(R.y0, 1.1),
    },
  ];
  for (const f of kit.furniture) {
    const b = boxAt(P(f.at), box({ ...f, at: ORIGIN }));
    deskFixed.push(b);
    fixed.push(outset(b, 0.2));
  }
  for (const { window, ax, ...q } of kit.spots) {
    if (window && r.y > 0) continue;
    const at = P(q.feet, ax);
    deskFixed.push(boxAt(at, { x: -0.5, y: -0.5, w: 1, h: 0.7 }));
    // Someone at a spot: their body above the feet and a little room around.
    fixed.push(boxAt(at, { x: -0.6, y: -0.9, w: 1.2, h: 1.4 }));
  }
  const cx = midway(R.x0, R.x1);
  const cy = midway(R.y0, R.y1);
  if (Object.values(ROLE_ZONE).includes(id)) {
    // The team's own desk and the designed temp row (see `seatIn`).
    const desks: LPoint[] = [
      { x: shift(cx, column), y: shift(cy, -0.4) },
      ...[shift(R.x0, 0.9), cx, shift(R.x1, -0.9)].map((x) => ({ x, y: shift(cy, 0.9) })),
    ];
    for (const q of desks) fixed.push(outset(boxAt(q, DESK_BODY), 0.25));
  }
  if (id === 'owner') {
    const q = P(OWNER_DESK_AT, 'start');
    fixed.push(boxAt(q, { x: -1.8, y: -1.4, w: 3.6, h: 3 }));
  }
  // The way in from the entrance, and where people stand on a break.
  if (id === 'reception')
    fixed.push({ ...boxAt({ x: cx, y: R.y1 }, { x: -1.3, y: -2.6, w: 2.6, h: 2.6 }) });
  if (id === 'break') fixed.push(boxAt({ x: R.x0, y: R.y0 }, { x: 0.5, y: 1, w: 3.6, h: 2.6 }));
  return {
    bounds: inset(R, 0.15, 0.05, 0.15, 0.15),
    fixed,
    deskBounds: inset(R, 0.4, 1.7, 0.4, 0.3),
    deskFixed,
    slots: [],
  };
}

/** The lounge's centre on a growing floor. */
function loungeAt(): LPoint {
  const a = planAxes();
  return { x: linAt(a.x, STANDARD.lounge.x), y: linAt(a.y, STANDARD.lounge.y) };
}

/** The hall: the floor between the rooms, with a corridor along every room wall. */
function hallSpace(): Space {
  const a = planAxes();
  const L = loungeAt();
  const fixed: Area[] = [];
  for (const id of ZONE_IDS) {
    const r = STANDARD.rooms[id];
    const R = roomArea(r);
    // Wider outside the doorways.
    fixed.push(outset(R, 0.6), ...doorAreas(r, R).map((d) => outset(d, 1.2)));
  }
  fixed.push(boxAt(L, { x: -3, y: -1.6, w: 6, h: 3 }));
  for (const f of loungeFurniture()) fixed.push(outset(boxAt(L, box(f)), 0.2));
  for (const q of STANDARD.plants) {
    const at = { x: linAt(a.x, q.x), y: linAt(a.y, q.y) };
    fixed.push(outset(boxAt(at, box(plant(0, 0))), 0.2));
  }
  for (const q of STANDARD.spots) {
    const at = { x: linAt(a.x, q.feet.x), y: linAt(a.y, q.feet.y) };
    fixed.push(boxAt(at, { x: -0.6, y: -0.9, w: 1.2, h: 1.4 }));
  }
  const floor = roomArea({ x: 0, y: 0, ...STANDARD.floor });
  const bounds = inset(floor, 0.5, 0.5, 0.5, 0.5);
  return { bounds, fixed, deskBounds: bounds, deskFixed: fixed, slots: [] };
}

/** Floor sizes a desk grid is fitted to: common screens (1920×1080, 2000×1000, 3440×1440). */
const DESK_FIT = [
  { w: 34, h: 14 },
  { w: BASE_FLOOR.w, h: BASE_FLOOR.h },
  { w: 53, h: 17 },
];

const columns = new Map<ZoneId, number>();

/**
 * Where a stretched team room's desk grid runs, from the middle of the room: one column on the
 * middle (0) or two either side of it (−1), whichever fits more desks on common screens. The
 * team's own desk is the grid column nearest its designed place.
 */
function deskColumn(id: ZoneId): number {
  let best = columns.get(id);
  if (best !== undefined) return best;
  const sp = roomSpace(id, 0);
  const R = roomArea(STANDARD.rooms[id]);
  const fits = (off: number) =>
    DESK_FIT.reduce((sum, q) => {
      const size = sizeOf(q.w, q.h);
      let n = 0;
      for (let j = -6; j <= 8; j++)
        for (let k = -8; k <= 8; k++) {
          if (k === 0 && j <= 0 && j >= -2) continue;
          const at = {
            x: shift(midway(R.x0, R.x1), off + k * DESK_GAP),
            y: shift(midway(R.y0, R.y1), -0.4 + j * ROW_GAP),
          };
          if (holds(sp, deskSlot('fit', at, { w: 0, h: 0 }), 0, size)) n++;
        }
      // A room needs three spare desks to have staff at all.
      return sum + (n >= 3 ? n : 0);
    }, 0);
  best = fits(-1) > fits(0) ? -1 : 0;
  columns.set(id, best);
  return best;
}

/**
 * Staff desks in a team room: a grid of `DESK_GAP` columns and `ROW_GAP` rows through the team's
 * own desk, clear of the doorways, the furniture, the wandering spots, the folders and the space
 * behind the team's desk. Nearest the team's desk first.
 */
function addDesks(id: ZoneId, r: Rect, d: Dresser): void {
  const R = roomArea(STANDARD.rooms[id]);
  const core = { x: r.x + r.w / 2 + deskColumn(id), y: r.y + r.h / 2 - 0.4 };
  const cx = shift(midway(R.x0, R.x1), deskColumn(id));
  const cy = shift(midway(R.y0, R.y1), -0.4);
  const cells: { k: number; j: number; q: Point }[] = [];
  for (let j = -6; j <= 8; j++)
    for (let k = -8; k <= 8; k++) {
      // Not the team's own desk, nor right behind it, where its name tag floats.
      if (k === 0 && j <= 0 && j >= -2) continue;
      cells.push({ k, j, q: { x: core.x + k * DESK_GAP, y: core.y + j * ROW_GAP } });
    }
  const far = (q: Point) => Math.hypot(q.x - core.x, (q.y - core.y) * 1.5);
  cells.sort((a, b) => far(a.q) - far(b.q) || a.q.y - b.q.y || a.q.x - b.q.x);
  for (const { k, j, q } of cells) {
    // Off this floor's room altogether: no need to look further.
    if (q.x < r.x || q.x > r.x + r.w || q.y < r.y || q.y > r.y + r.h) continue;
    const key = `staff-${id}-${String(k)}-${String(j)}`;
    if (d.has(key) || d.blocked(q, DESK_THINGS, DESK_INSIDE, true)) continue;
    d.add(deskSlot(key, { x: shift(cx, k * DESK_GAP), y: shift(cy, j * ROW_GAP) }, d.from));
  }
}

/**
 * Fill a stretched room's spare floor: its features (a game corner, armchairs, an aquarium...)
 * and a sofa where they fit, then shelves, cabinets, lamps and plants along the back wall, the
 * side walls and the front, clear of the desks, doorways, folders, spots and the name plate.
 */
function dressRoom(id: ZoneId, r: Rect, d: Dresser, seed: number): void {
  const R = roomArea(STANDARD.rooms[id]);
  const pinned = (q: Point): LPoint => ({
    x: pin(R.x0, R.x1, q.x - r.x, r.w),
    y: pin(R.y0, R.y1, q.y - r.y, r.h),
  });
  const kit = DECOR[id];
  const c = center(r);
  // Anchors from the back wall forward, from the middle outward.
  const along = steps(0, r.w / 2, 0.5).flatMap((x) => (x === 0 ? [c.x] : [c.x + x, c.x - x]));
  const anchors = steps(r.y + 1.75, r.y + r.h - 0.2, 0.25).flatMap((y) =>
    along.map((x) => ({ x, y })),
  );
  for (const [i, f] of kit.features.entries()) {
    const key = `${f}-${id}`;
    // A room with a game corner already has its TV.
    if (d.has(key) || (f === 'tv' && d.has(`gaming-${id}`))) continue;
    d.group(key, featureGroup(f, key, ORIGIN, seed + i), anchors, pinned);
  }
  if (kit.sofa && r.w * r.h >= 30) {
    // Against the front wall, or the back wall if the front is taken; a second in big rooms.
    const at = [r.y + r.h - 0.25, r.y + 2.2].flatMap((y) => along.map((x) => ({ x, y })));
    for (let n = d.count(`sofa-${id}`); n < (r.w * r.h >= 60 ? 2 : 1); n++) {
      const key = n === 0 ? `sofa-${id}` : `sofa-${id}-${String(n + 1)}`;
      if (!d.group(key, sofaGroup(key, ORIGIN, seed + n), at, pinned)) break;
    }
  }
  d.line(
    `back-${id}`,
    steps(r.x + r.w - 0.75, r.x + 0.75).map((x) => ({ x, y: r.y + 1.75 })),
    pinned,
    kit.back,
    seed,
  );
  for (const x of [r.x + 0.6, r.x + r.w - 0.6])
    d.line(
      `side-${id}`,
      steps(r.y + 2.6, r.y + r.h - 0.3).map((y) => ({ x, y })),
      pinned,
      kit.side,
      seed + 1,
    );
  d.line(
    `front-${id}`,
    steps(r.x + 0.6, r.x + r.w - 0.6).map((x) => ({ x, y: r.y + r.h - 0.2 })),
    pinned,
    ['plant', 'lamp'],
    seed,
    3,
  );
}

/**
 * The hall either side of the lounge: a game corner, ping-pong, arcade machines, foosball,
 * drinks and a fish tank, nearest first, then sofa corners in what is left.
 */
function dressHall(p: PlanSpec, d: Dresser): void {
  const l = p.lounge;
  const a = planAxes();
  // Hall things keep their share of the floor between the rooms, like the hall plants.
  const pinned = (q: Point): LPoint => ({
    x: linFrom(a.x, d.size.gx, q.x),
    y: linFrom(a.y, d.size.gy, q.y),
  });
  const ys = steps(l.y - 1, l.y + 1.6, 0.5);
  // Most wanted first, each at the free place nearest the lounge, alternating sides.
  const near: Point[] = [];
  for (let x = 4.2; x < p.floor.w; x += 0.5)
    for (const side of [-1, 1]) near.push(...ys.map((y) => ({ x: l.x + side * x, y })));
  for (const [i, f] of HALL_FEATURES.entries()) {
    const key = `${f}-hall`;
    if (!d.has(key)) d.group(key, featureGroup(f, key, ORIGIN, i + 2), near, pinned);
  }
  let n = d.count('sofa-hall');
  for (const side of [-1, 1])
    for (let dx = 4.2; dx < p.floor.w; dx += 0.5) {
      const x = l.x + side * dx;
      const at = [l.y + 0.6, l.y + 1.1, l.y + 0.1].map((y) => ({ x, y }));
      const key = `sofa-hall-${String(n + 1)}`;
      const sofa = d.group(key, sofaGroup(key, ORIGIN, n + 1), at, pinned);
      if (!sofa) continue;
      n++;
      const y = value(sofa.at.y, d.size.gy);
      d.line('hall', [{ x: x + side * 1.9, y }], pinned, ['plant', 'lamp'], n);
      dx += 3.5;
    }
}

let spaces: Map<ZoneId | 'hall', Space> | undefined;

/** Every room's slot list (see the section comment), made on first use. */
function growth(): Map<ZoneId | 'hall', Space> {
  if (spaces) return spaces;
  const made = new Map<ZoneId | 'hall', Space>();
  for (const id of ZONE_IDS) made.set(id, roomSpace(id));
  const hall = hallSpace();
  made.set('hall', hall);
  const later = GROW_W.flatMap((w) => GROW_H.map((h) => ({ w, h })))
    .filter((q) => q.w !== BASE_FLOOR.w || q.h !== BASE_FLOOR.h)
    .sort((a, b) => a.w * a.h - b.w * b.h || a.w - b.w);
  for (const [n, q] of [BASE_FLOOR, ...later].entries()) {
    const size = sizeOf(q.w, q.h);
    // The base layout shows on any floor it fits; the rest from the floor they were made for.
    const from = n === 0 ? { w: 0, h: 0 } : q;
    const spec = stretch(STANDARD, q.w, q.h);
    for (const [i, id] of ZONE_IDS.entries()) {
      const sp = made.get(id);
      if (!sp) continue;
      const d = new Dresser(sp, size, from);
      if (Object.values(ROLE_ZONE).includes(id)) addDesks(id, spec.rooms[id], d);
      dressRoom(id, spec.rooms[id], d, i);
    }
    dressHall(spec, new Dresser(hall, size, from));
  }
  spaces = made;
  return made;
}

/** The slots that show on a `w`×`h` floor: staff desks by room, and furniture with its spots. */
function grownAt(
  w: number,
  h: number,
): { furniture: Furniture[]; spots: SpotSpec[]; desks: Map<ZoneId, StaffDesk[]> } {
  const size = sizeOf(w, h);
  const furniture: Furniture[] = [];
  const spots: SpotSpec[] = [];
  const desks = new Map<ZoneId, StaffDesk[]>();
  for (const [zone, sp] of growth()) {
    for (const [i, s] of sp.slots.entries()) {
      if (!holds(sp, s, i, size)) continue;
      const o = { x: value(s.at.x, size.gx), y: value(s.at.y, size.gy) };
      if (s.desk && zone !== 'hall') {
        desks.set(zone, [...(desks.get(zone) ?? []), { ...s.desk, seat: o }]);
        continue;
      }
      for (const [n, f] of s.group.furniture.entries())
        furniture.push({
          ...f,
          id: `${s.key}#${String(n)}`,
          at: { x: o.x + f.at.x, y: o.y + f.at.y },
        });
      for (const q of s.group.spots)
        spots.push({ ...q, feet: { x: o.x + q.feet.x, y: o.y + q.feet.y } });
    }
  }
  return { furniture, spots, desks };
}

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
    rooms: roomsAt({
      product: { x: 0, y: 0 },
      engineering: { x: 0, y: 5 },
      break: { x: 0, y: 11 },
      owner: { x: 0, y: 16 },
      reception: { x: 0, y: 20 },
      architecture: { x: 9, y: 0 },
      qa: { x: 9, y: 5 },
      review: { x: 9, y: 11 },
      ops: { x: 9, y: 15 },
    }),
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
    staff: false,
  }),
};

const sized = new Map<string, Plan>();

/** The standard plan stretched to `w`×`h` floor tiles (never smaller than it is). */
export function standardAt(w: number, h: number): Plan {
  const fw = Math.min(MAX_FLOOR.w, Math.max(STANDARD.floor.w, Math.floor(w)));
  const fh = Math.min(MAX_FLOOR.h, Math.max(STANDARD.floor.h, Math.floor(h)));
  if (fw === STANDARD.floor.w && fh === STANDARD.floor.h) return PLANS.standard;
  const key = `${String(fw)}x${String(fh)}`;
  let plan = sized.get(key);
  if (!plan) {
    plan = makePlan(stretch(STANDARD, fw, fh));
    sized.set(key, plan);
  }
  return plan;
}

/**
 * A sample of the plans the office can show, for tests: the standard plan, stretched wider,
 * taller or both (the base layout's 41×16 too), and the tall plan for phones.
 */
export function samplePlans(): readonly Plan[] {
  return [
    PLANS.standard,
    ...[24, 28, 32, 36, 40, 48, 56, 64].map((w) => standardAt(w, 14)),
    ...[16, 20, 24, 30].map((h) => standardAt(22, h)),
    standardAt(40, 16),
    standardAt(41, 16),
    standardAt(54, 18),
    standardAt(30, 22),
    PLANS.tall,
  ];
}

/**
 * How far to zoom the office for a screen of this size, in screen pixels per art pixel: as big
 * as the standard plan fits, in half steps (pixels stay even on high-density screens), and no
 * more than `MAX_ZOOM`.
 */
export function zoomFor(width: number, height: number): number {
  const s = Math.min(
    MAX_ZOOM,
    width / (STANDARD.floor.w * TILE),
    height / ((STANDARD.floor.h + WALL_TILES) * TILE),
  );
  return s >= 2 ? Math.floor(s * 2) / 2 : s;
}

/**
 * The plan for a screen of this size: the standard plan stretched to fill the screen at
 * `zoomFor`'s zoom, or the tall plan on phones. `current` is kept when the size comes out the same.
 */
export function planFor(width: number, height: number, current?: Plan): Plan {
  if (width / Math.max(1, height) < TALL_BELOW) return PLANS.tall;
  const tile = TILE * zoomFor(width, height);
  const plan = standardAt(width / tile, height / tile - WALL_TILES);
  return current?.id === plan.id ? current : plan;
}

/**
 * Where an agent sits, behind its desk. Core roles have a fixed desk; temp hires get desks in a
 * row in front of it. Three temps per role fit in every room; a fourth starts a row that the
 * shorter rooms can't hold.
 */
export function deskOf(plan: Plan, role: AgentRole, tempIndex = 0): Point {
  return plan.seats[role][tempIndex] ?? seatIn(plan.zones[ROLE_ZONE[role]].rect, tempIndex);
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

/** Glass partitions along every room edge that isn't the outer wall, each with a doorway. */
export function partitions(plan: Plan): Wall[] {
  const walls: Wall[] = [];
  const edge = (x: number, y: number, len: number, horizontal: boolean) => {
    const start = Math.floor(len / 2 - DOORWAY / 2);
    walls.push({ x, y, len, horizontal, gap: [start, start + DOORWAY] });
  };
  for (const z of Object.values(plan.zones)) {
    const { x, y, w, h } = z.rect;
    if (y > 0) edge(x * TILE, y * TILE, w * TILE, true);
    if (y + h < plan.floor.h) edge(x * TILE, (y + h) * TILE - 2, w * TILE, true);
    if (x > 0) edge(x * TILE, y * TILE, h * TILE, false);
    if (x + w < plan.floor.w) edge((x + w) * TILE - 2, y * TILE, h * TILE, false);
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
