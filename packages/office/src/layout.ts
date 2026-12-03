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

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The floor just inside each doorway of a room, which stays clear. */
function doorways(r: Rect, floor: { w: number; h: number }): Rect[] {
  const doors: Rect[] = [];
  if (r.y > 0) doors.push({ x: r.x + r.w / 2 - 1.1, y: r.y, w: 2.2, h: 0.8 });
  if (r.y + r.h < floor.h) doors.push({ x: r.x + r.w / 2 - 1.1, y: r.y + r.h - 1, w: 2.2, h: 1 });
  if (r.x > 0) doors.push({ x: r.x, y: r.y + r.h / 2 - 1.3, w: 0.8, h: 2.6 });
  if (r.x + r.w < floor.w)
    doors.push({ x: r.x + r.w - 0.8, y: r.y + r.h / 2 - 1.3, w: 0.8, h: 2.6 });
  return doors;
}

/** The corner along the bottom-left wall where folders queue (`folderSlot`). */
const folderCorner = (r: Rect): Rect => ({ x: r.x + 0.3, y: r.y + r.h - 1.3, w: 2.9, h: 1.3 });

/** A desk at this seat with its person: head above the seat, desk below it. */
const deskBody = (q: Point): Rect => ({ x: q.x - 0.8, y: q.y - 1, w: 1.6, h: 2 });

/**
 * The desk columns of a stretched team room: `DESK_GAP` apart and centred in the room, so
 * every desk lines up with its neighbours and the gaps are even.
 */
function deskColumns(r: Rect): number[] {
  const n = Math.max(1, Math.floor((r.w - 1.6 - 1.5) / DESK_GAP) + 1);
  const x0 = r.x + r.w / 2 - ((n - 1) * DESK_GAP) / 2;
  return Array.from({ length: n }, (_, i) => x0 + i * DESK_GAP);
}

/** The team's own desk: in the middle of the room, on the nearest desk column when stretched. */
function coreSeat(r: Rect, grid: boolean): Point {
  const c = seatIn(r, 0);
  if (!grid) return c;
  const x = deskColumns(r).reduce((a, b) => (Math.abs(b - c.x) < Math.abs(a - c.x) ? b : a));
  return { x, y: c.y };
}

/**
 * Desks in a stretched team room: a grid of `DESK_GAP` columns and `ROW_GAP` rows through the
 * team's own desk, keeping the cells clear of the doorways, the furniture, the wandering spots,
 * the folders and the space behind the team's desk. Nearest the team's desk first.
 */
function roomSlots(r: Rect, plan: { floor: { w: number; h: number } }, keepOut: Rect[]): Point[] {
  const core = coreSeat(r, true);
  const blocked = [...doorways(r, plan.floor), folderCorner(r), ...keepOut];
  const ok = (x: number, y: number) => {
    // Inside the room: head below the name plate.
    if (x - 0.75 < r.x + 0.4 || x + 0.75 > r.x + r.w - 0.4) return false;
    if (y < r.y + 1.7 || y + 1 > r.y + r.h - 0.3) return false;
    if (x === core.x && y === core.y) return false;
    // Nothing right behind the team's own desk, where its name tag floats.
    if (x === core.x && y < core.y && core.y - y < 3.2) return false;
    return !blocked.some((k) => overlaps(deskBody({ x, y }), k));
  };
  const slots: Point[] = [];
  for (let j = -6; j <= 8; j++) {
    const y = core.y + j * ROW_GAP;
    for (const x of deskColumns(r)) if (ok(x, y)) slots.push({ x, y });
  }
  const d = (q: Point) => Math.hypot(q.x - core.x, (q.y - core.y) * 1.5);
  return slots.sort((a, b) => d(a) - d(b) || a.y - b.y || a.x - b.x);
}

/**
 * A team room's desks: the core desk, three temp desks (the nearest slots, or the row in front
 * when the room is too small), and staff desks on every slot. A staff member whose desk a temp
 * needs steps out while the temp is there (the renderer hides them).
 */
function teamDesks(
  r: Rect,
  plan: { floor: { w: number; h: number } },
  keepOut: Rect[],
  staff: boolean,
): { seats: Point[]; staff: Point[] } {
  const found = staff ? roomSlots(r, plan, keepOut) : [];
  // A room with fewer than three spare desks keeps the designed temp row and no staff.
  const slots = found.length >= 3 ? found : [];
  const seats = [coreSeat(r, slots.length > 0)];
  // Temps take the three desks nearest the team's own, or the row in front.
  for (let i = 1; i <= 3; i++) seats.push(slots[i - 1] ?? seatIn(r, i));
  return { seats, staff: slots };
}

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
const grow = (r: Rect, d: number): Rect => ({
  x: r.x - d,
  y: r.y - d,
  w: r.w + 2 * d,
  h: r.h + 2 * d,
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
  zBias: 4,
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
          { kind: 'tv', at, w: 30, h: 22, foot: 6 },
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
        furniture: [{ kind: 'tv', at, w: 30, h: 22, foot: 6 }],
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

/** Somewhere to put things: furniture fits if it keeps `gap` tiles from everything taken. */
class Floor {
  readonly furniture: Furniture[] = [];
  readonly spots: SpotSpec[] = [];
  constructor(
    private readonly bounds: Rect,
    private readonly taken: Rect[],
  ) {}
  fits(f: Furniture, extra: Rect[] = [], gap = 0.3): boolean {
    const b = box(f);
    const r = this.bounds;
    if (b.x < r.x || b.x + b.w > r.x + r.w || b.y < r.y || f.at.y > r.y + r.h) return false;
    return ![b, ...extra].some((q) => this.taken.some((k) => overlaps(grow(q, gap), k)));
  }
  put(f: Furniture): void {
    this.furniture.push(f);
    this.taken.push(box(f));
  }
  /** A group at the first anchor where all of it fits, with its reserved floor kept clear. */
  group(make: (at: Point) => Group, at: Point[]): boolean {
    for (const a of at) {
      const g = make(a);
      // Rugs only need to stay off other things, not keep a walking gap.
      // The floor kept free to stand on needs no gap of its own.
      const ok =
        g.furniture.every((f) => this.fits(f, [], f.kind === 'rug' ? 0.05 : 0.3)) &&
        !g.reserve.some((q) => this.taken.some((k) => overlaps(grow(q, 0.05), k)));
      const r = this.bounds;
      const within = (q: Rect) =>
        q.x >= r.x && q.y >= r.y && q.x + q.w <= r.x + r.w && q.y + q.h <= r.y + r.h;
      // Its spots and the floor in front of it stay inside the room too.
      const inside = [...g.reserve, ...g.spots.map((q) => ({ ...q.feet, w: 0, h: 0 }))].every(
        within,
      );
      if (!ok || !inside) continue;
      for (const f of g.furniture) this.put(f);
      this.taken.push(...g.reserve);
      this.spots.push(...g.spots);
      return true;
    }
    return false;
  }
  /**
   * Things along a line, cycling through `kinds`, each placed where it first fits and at least
   * `spacing` tiles after the last one.
   */
  line(points: Point[], kinds: Decor[], seed: number, spacing = 0): void {
    let n = 0;
    let last: Point | null = null;
    for (const at of points) {
      if (last && Math.hypot(at.x - last.x, at.y - last.y) < spacing) continue;
      // The next kind in turn, or the one after it if that doesn't fit here.
      for (let k = 0; k < kinds.length; k++) {
        const f = decor(kinds[(n + k) % kinds.length] ?? 'plant', at, seed + n);
        if (!this.fits(f)) continue;
        this.put(f);
        last = at;
        n += k + 1;
        break;
      }
    }
  }
}

const steps = (from: number, to: number, step = 0.25): number[] => {
  const out: number[] = [];
  if (from <= to) for (let v = from; v <= to + 1e-9; v += step) out.push(v);
  else for (let v = from; v >= to - 1e-9; v -= step) out.push(v);
  return out;
};

/**
 * Fill a stretched room's spare floor: its features (a game corner, armchairs, an aquarium...)
 * and a sofa where they fit, then shelves, cabinets, lamps and plants along the back wall, the
 * side walls and the front, clear of the desks, doorways, folders, spots and the name plate.
 */
function dressRoom(id: ZoneId, r: Rect, taken: Rect[], seed: number): Floor {
  const fl = new Floor({ x: r.x + 0.15, y: r.y + 0.05, w: r.w - 0.3, h: r.h - 0.2 }, [
    ...taken,
    // The name plate in the top-left corner.
    { x: r.x, y: r.y, w: (ZONE_LABEL[id].length * 4 + 12) / 16, h: 1.1 },
  ]);
  const kit = DECOR[id];
  const c = center(r);
  // Anchors from the back wall forward, from the middle outward.
  const along = steps(0, r.w / 2, 0.5).flatMap((d) => (d === 0 ? [c.x] : [c.x + d, c.x - d]));
  const anchors = steps(r.y + 1.75, r.y + r.h - 0.2, 0.25).flatMap((y) =>
    along.map((x) => ({ x, y })),
  );
  let gaming = false;
  for (const [i, f] of kit.features.entries()) {
    // A room with a game corner already has its TV.
    if (f === 'tv' && gaming) continue;
    const placed = fl.group((at) => featureGroup(f, `${f}-${id}`, at, seed + i), anchors);
    if (f === 'gaming') gaming = placed;
  }
  if (kit.sofa && r.w * r.h >= 30) {
    // Against the front wall, or the back wall if the front is taken; a second in big rooms.
    const at = [r.y + r.h - 0.25, r.y + 2.2].flatMap((y) => along.map((x) => ({ x, y })));
    const sofa = (n: string, v: number) => fl.group((a) => sofaGroup(n, a, v), at);
    if (sofa(`sofa-${id}`, seed) && r.w * r.h >= 60) sofa(`sofa-${id}-b`, seed + 1);
  }
  fl.line(
    steps(r.x + r.w - 0.75, r.x + 0.75).map((x) => ({ x, y: r.y + 1.75 })),
    kit.back,
    seed,
  );
  for (const x of [r.x + 0.6, r.x + r.w - 0.6])
    fl.line(
      steps(r.y + 2.6, r.y + r.h - 0.3).map((y) => ({ x, y })),
      kit.side,
      seed + 1,
    );
  fl.line(
    steps(r.x + 0.6, r.x + r.w - 0.6).map((x) => ({ x, y: r.y + r.h - 0.2 })),
    ['plant', 'lamp'],
    seed,
    3,
  );
  return fl;
}

/**
 * The hall either side of the lounge: a game corner, ping-pong, arcade machines, foosball,
 * drinks and a fish tank, nearest first, then sofa corners in what is left.
 */
function dressHall(p: PlanSpec, taken: Rect[]): Floor {
  const fl = new Floor({ x: 0.5, y: 0.5, w: p.floor.w - 1, h: p.floor.h - 1 }, [
    // A corridor along every room wall, wider outside the doorways, and the lounge stay open.
    ...Object.values(p.rooms).flatMap((r) => [
      grow(r, 0.6),
      ...doorways(r, p.floor).map((d) => grow(d, 1.2)),
    ]),
    { x: p.lounge.x - 3, y: p.lounge.y - 1.6, w: 6, h: 3 },
    ...taken,
  ]);
  const l = p.lounge;
  const ys = steps(l.y - 1, l.y + 1.6, 0.5);
  // Most wanted first, each at the free place nearest the lounge, alternating sides.
  const near: Point[] = [];
  for (let d = 4.2; d < p.floor.w; d += 0.5)
    for (const side of [-1, 1]) near.push(...ys.map((y) => ({ x: l.x + side * d, y })));
  for (const [i, f] of HALL_FEATURES.entries())
    fl.group((a) => featureGroup(f, `${f}-hall`, a, i + 2), near);
  let n = 0;
  for (const side of [-1, 1])
    for (let d = 4.2; d < p.floor.w; d += 0.5) {
      const x = l.x + side * d;
      const at = [l.y + 0.6, l.y + 1.1, l.y + 0.1].map((y) => ({ x, y }));
      const id = `sofa-hall-${String(n + 1)}`;
      if (!fl.group((a) => sofaGroup(id, a, n + 1), at)) continue;
      n++;
      const last = fl.furniture.at(-1);
      if (last) fl.line([{ x: x + side * 1.9, y: last.at.y }], ['plant', 'lamp'], n);
      d += 3.5;
    }
  return fl;
}

function makePlan(p: PlanSpec): Plan {
  const zones = Object.fromEntries(
    ZONE_IDS.map((id) => [
      id,
      { id, label: ZONE_LABEL[id], rect: p.rooms[id], floor: ZONE_SIZE[id].floor },
    ]),
  ) as Record<ZoneId, Zone>;
  const furniture: Furniture[] = [];
  const spots: Spot[] = [];
  const inRoom = new Map<ZoneId, Rect[]>();
  for (const id of ZONE_IDS) {
    const r = p.rooms[id];
    const base = ZONE_SIZE[id];
    const kit = ROOM_KIT[id];
    const keepOut: Rect[] = [];
    for (const f of kit.furniture) {
      const at = { x: r.x + place(f.at.x, base.w, r.w), y: r.y + place(f.at.y, base.h, r.h) };
      furniture.push({ ...f, at });
      keepOut.push({ x: at.x - f.w / 32, y: at.y - f.h / 16, w: f.w / 16, h: f.h / 16 });
    }
    for (const { window, ax, ...s } of kit.spots) {
      if (window && r.y > 0) continue;
      const feet = {
        x: r.x + place(s.feet.x, base.w, r.w, ax),
        y: r.y + place(s.feet.y, base.h, r.h),
      };
      spots.push({ ...s, feet });
      keepOut.push({ x: feet.x - 0.5, y: feet.y - 0.5, w: 1, h: 0.7 });
    }
    inRoom.set(id, keepOut);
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
    if (s.window && s.feet.y >= 1.5) continue;
    // Plan-building hints don't belong in the finished spot.
    const spot: SpotSpec = { ...s };
    delete spot.window;
    delete spot.ax;
    spots.push(spot);
  }
  const staffDesks: StaffDesk[] = [];
  const seats = {} as Record<AgentRole, Point[]>;
  for (const role of Object.keys(ROLE_ZONE) as AgentRole[]) {
    const id = ROLE_ZONE[role];
    const team = teamDesks(p.rooms[id], p, inRoom.get(id) ?? [], p.staff);
    seats[role] = team.seats;
    for (const seatAt of team.staff) {
      const i = staffDesks.length;
      // About four in five desks have someone at them.
      staffDesks.push({ id: `staff-${String(i)}`, seat: seatAt, staffed: (i * 7 + 3) % 5 !== 0 });
    }
  }
  const owner = p.rooms.owner;
  const ob = ZONE_SIZE.owner;
  // In a stretched office the desk keeps to the left, leaving the right for a TV and armchairs.
  const ownerDesk = {
    x: owner.x + place(OWNER_DESK_AT.x, ob.w, owner.w, p.staff ? 'start' : undefined),
    y: owner.y + place(OWNER_DESK_AT.y, ob.h, owner.h),
  };
  if (p.staff) {
    // Stretched rooms get sofas and wall furniture in the floor the desks leave.
    const desks = [...Object.values(seats).flat(), ...staffDesks.map((d) => d.seat)];
    const bk = p.rooms.break;
    const taken: Rect[] = [
      ...desks.map((q) => grow(deskBody(q), 0.25)),
      { x: ownerDesk.x - 1.8, y: ownerDesk.y - 1.4, w: 3.6, h: 3 },
      // The way in from the entrance, and where people stand on a break.
      { x: p.doorX - 1.3, y: p.floor.h - 2.6, w: 2.6, h: 2.6 },
      { x: bk.x + 0.5, y: bk.y + 1, w: 3.6, h: 2.6 },
      ...furniture.map((f) => grow(box(f), 0.2)),
      // Someone at a spot: their body above the feet and a little room around.
      ...spots.map((q) => ({ x: q.feet.x - 0.6, y: q.feet.y - 0.9, w: 1.2, h: 1.4 })),
    ];
    for (const [i, id] of ZONE_IDS.entries()) {
      const r = p.rooms[id];
      const fl = dressRoom(id, r, [...taken, ...doorways(r, p.floor), folderCorner(r)], i);
      furniture.push(...fl.furniture);
      spots.push(...fl.spots);
      taken.push(...fl.furniture.map(box));
    }
    const hall = dressHall(p, taken);
    furniture.push(...hall.furniture);
    spots.push(...hall.spots);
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

/**
 * Piecewise-linear stretch of one axis: room edges (`edges`) move to rounded tile positions
 * scaled by `k`, and anything between two edges keeps its share of the gap.
 */
function stretchAxis(edges: number[], k: number): (v: number) => number {
  const sorted = [...new Set(edges)].sort((a, b) => a - b);
  const to = (e: number) => Math.round(e * k);
  return (v) => {
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i] ?? 0;
      const b = sorted[i + 1] ?? 0;
      if (v >= a && v <= b) return to(a) + ((v - a) / (b - a)) * (to(b) - to(a));
    }
    return v * k;
  };
}

/**
 * The standard plan stretched to `w`×`h` tiles: every room grows in proportion, so the rooms
 * keep their order and neighbours, and the team rooms fill up with staff desks.
 */
function stretch(base: PlanSpec, w: number, h: number): PlanSpec {
  const rooms = Object.values(base.rooms);
  const X = stretchAxis(
    [0, base.floor.w, ...rooms.flatMap((r) => [r.x, r.x + r.w])],
    w / base.floor.w,
  );
  const Y = stretchAxis(
    [0, base.floor.h, ...rooms.flatMap((r) => [r.y, r.y + r.h])],
    h / base.floor.h,
  );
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
 * taller or both, and the tall plan for phones.
 */
export const ALL_PLANS: readonly Plan[] = [
  PLANS.standard,
  ...[24, 28, 32, 36, 40, 48, 56, 64].map((w) => standardAt(w, 14)),
  ...[16, 20, 24, 30].map((h) => standardAt(22, h)),
  standardAt(40, 16),
  standardAt(54, 18),
  standardAt(30, 22),
  PLANS.tall,
];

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
