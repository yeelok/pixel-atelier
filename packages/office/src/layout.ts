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

/** Seat to seat along a row of desks, and row to row (tiles). */
const DESK_GAP = 1.9;
const ROW_GAP = 1.5;

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Desks in a grown team room: rows lined up with the team's own desk, either side of it and
 * above and below where the room is tall enough, clear of the doorways, the furniture, the
 * wandering spots and the folders along the bottom. Nearest the team's desk first.
 */
function roomSlots(r: Rect, plan: { floor: { w: number; h: number } }, keepOut: Rect[]): Point[] {
  const core = seatIn(r, 0);
  // The floor just inside each doorway stays clear, and so does the folder corner.
  const doors: Rect[] = [{ x: r.x + 0.3, y: r.y + r.h - 1.5, w: 3.1, h: 1.5 }];
  if (r.y > 0) doors.push({ x: r.x + r.w / 2 - 1.3, y: r.y, w: 2.6, h: 0.8 });
  if (r.y + r.h < plan.floor.h)
    doors.push({ x: r.x + r.w / 2 - 1.3, y: r.y + r.h - 0.8, w: 2.6, h: 0.8 });
  if (r.x > 0) doors.push({ x: r.x, y: r.y + r.h / 2 - 1.3, w: 0.8, h: 2.6 });
  if (r.x + r.w < plan.floor.w)
    doors.push({ x: r.x + r.w - 0.8, y: r.y + r.h / 2 - 1.3, w: 0.8, h: 2.6 });
  const ok = (x: number, y: number) => {
    // Inside the room: head below the name plate.
    if (x - 0.75 < r.x + 0.4 || x + 0.75 > r.x + r.w - 0.4) return false;
    if (y < r.y + 1.7 || y + 1 > r.y + r.h - 0.3) return false;
    if (Math.abs(x - core.x) < DESK_GAP && Math.abs(y - core.y) < 1.2) return false;
    // Nothing right behind the team's own desk, where its name tag floats.
    if (Math.abs(x - core.x) < DESK_GAP && y < core.y && core.y - y < 3.2) return false;
    // The person (head up) and their desk (below the seat).
    const body: Rect = { x: x - 0.8, y: y - 1, w: 1.6, h: 2 };
    return ![...doors, ...keepOut].some((k) => overlaps(body, k));
  };
  // Rows in line with the team's desk; each packed from wall to wall around it.
  const slots: Point[] = [];
  for (let j = -4; j <= 4; j++) {
    const y = core.y + j * ROW_GAP;
    for (let x = r.x + 1.15; x <= r.x + r.w - 1.15;) {
      if (ok(x, y)) {
        slots.push({ x, y });
        x += DESK_GAP;
      } else x += 0.1;
    }
  }
  const d = (q: Point) => Math.hypot(q.x - core.x, (q.y - core.y) * 1.5);
  return slots.sort((a, b) => d(a) - d(b) || a.x - b.x);
}

/**
 * A team room's desks: the core desk, three temp desks (the nearest slots, or the row in front
 * when the room is too small), and staff desks on every slot. A staff member whose desk a temp
 * needs, or stands in the way of, steps out while the temp is there (the renderer hides them).
 */
function teamDesks(
  r: Rect,
  plan: { floor: { w: number; h: number } },
  keepOut: Rect[],
  staff: boolean,
): { seats: Point[]; staff: Point[] } {
  const slots = staff ? roomSlots(r, plan, keepOut) : [];
  const seats = [seatIn(r, 0)];
  // Temps take the three desks nearest the team's own, or the row in front if there aren't three.
  for (let i = 1; i <= 3; i++)
    seats.push((slots.length >= 3 ? slots[i - 1] : null) ?? seatIn(r, i));
  return { seats, staff: slots };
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
  return {
    id: p.id,
    floor: p.floor,
    zones,
    door: { x: p.doorX, y: p.floor.h },
    ownerDesk: {
      x: owner.x + place(OWNER_DESK_AT.x, ob.w, owner.w),
      y: owner.y + place(OWNER_DESK_AT.y, ob.h, owner.h),
    },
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

/** Floor sizes the standard plan stretches to: wider (up to 3 : 1) or taller (to about 0.8 : 1). */
const WIDER = [24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 54];
const TALLER = [16, 18, 20, 22, 24];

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

/**
 * Every plan the office can show: the standard plan, stretched wider or taller to match the
 * screen, and the tall plan for phones.
 */
export const ALL_PLANS: readonly Plan[] = [
  PLANS.standard,
  ...WIDER.map((w) => makePlan(stretch(STANDARD, w, 14))),
  ...TALLER.map((h) => makePlan(stretch(STANDARD, 22, h))),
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
  if (current && off(current) - off(best) < 0.03) return current;
  return best;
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
