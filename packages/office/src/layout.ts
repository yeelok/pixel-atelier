import type { AgentRole, Stage } from '@pixel-atelier/events';

/**
 * The office floor plan (office-view.md §1): the pipeline laid out as rooms, so a job's folder
 * physically moves through the office. Seen from above at a slight angle: the window wall runs
 * along the top, and coordinates are in floor tiles with (0,0) at the top-left of the floor.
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

export const FLOOR = { w: 22, h: 14 };

export const ZONES: Record<ZoneId, Zone> = {
  product: {
    id: 'product',
    label: 'Product corner',
    rect: { x: 0, y: 0, w: 6, h: 5 },
    floor: 0xe9d8a6,
  },
  architecture: {
    id: 'architecture',
    label: 'Architecture room',
    rect: { x: 6, y: 0, w: 5, h: 5 },
    floor: 0xbfd7ea,
  },
  engineering: {
    id: 'engineering',
    label: 'Engineering pod',
    rect: { x: 11, y: 0, w: 6, h: 6 },
    floor: 0xcfe3c1,
  },
  qa: { id: 'qa', label: 'QA lab', rect: { x: 17, y: 0, w: 5, h: 6 }, floor: 0xd9c9e8 },
  break: { id: 'break', label: 'Break room', rect: { x: 0, y: 5, w: 5, h: 5 }, floor: 0xf1c6a8 },
  review: {
    id: 'review',
    label: 'Review desk',
    rect: { x: 17, y: 6, w: 5, h: 4 },
    floor: 0xf3d1d1,
  },
  reception: {
    id: 'reception',
    label: 'Reception',
    rect: { x: 0, y: 10, w: 6, h: 4 },
    floor: 0xd8d2c4,
  },
  owner: { id: 'owner', label: 'Your office', rect: { x: 7, y: 10, w: 6, h: 4 }, floor: 0xc9b79c },
  ops: { id: 'ops', label: 'Server room', rect: { x: 17, y: 10, w: 5, h: 4 }, floor: 0xb8c4cc },
};

/** The door where temp hires walk in and out. */
export const DOOR: Point = { x: 3, y: 14 };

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

const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/**
 * Where an agent sits, behind its desk. Core roles have a fixed desk; temp hires get desks in a
 * row in front of it. Three temps per role fit in every room; a fourth starts a row that the
 * shorter rooms can't hold.
 */
export function deskOf(role: AgentRole, tempIndex = 0): Point {
  const r = ZONES[ROLE_ZONE[role]].rect;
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
export function breakSpot(i: number): Point {
  const r = ZONES.break.rect;
  return { x: r.x + 1 + (i % 3) * 1.2, y: r.y + 1.7 + Math.floor(i / 3) * 1.3 };
}

/** Folder slots in a zone, stacked in rows (the queue at reception, the owner's in-tray…). */
export function folderSlot(zone: ZoneId, i: number): Point {
  const r = ZONES[zone].rect;
  return { x: r.x + 0.8 + (i % 4) * 0.7, y: r.y + r.h - 0.9 - Math.floor(i / 4) * 0.6 };
}

/** The owner's desk, where gate folders glow (FR-019). */
export const OWNER_DESK: Point = { x: 10, y: 11.5 };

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

/** A partition segment in world pixels, with its doorway gap (offsets along the segment). */
export type Wall = {
  x: number;
  y: number;
  len: number;
  horizontal: boolean;
  gap: [number, number];
};

/** Glass partitions along every room edge that isn't the outer wall, each with a doorway. */
export function partitions(): Wall[] {
  const walls: Wall[] = [];
  const edge = (x: number, y: number, len: number, horizontal: boolean) => {
    const start = Math.floor(len / 2 - DOORWAY / 2);
    walls.push({ x, y, len, horizontal, gap: [start, start + DOORWAY] });
  };
  for (const z of Object.values(ZONES)) {
    const { x, y, w, h } = z.rect;
    if (y > 0) edge(x * TILE, y * TILE, w * TILE, true);
    if (y + h < FLOOR.h) edge(x * TILE, (y + h) * TILE - 2, w * TILE, true);
    if (x > 0) edge(x * TILE, y * TILE, h * TILE, false);
    if (x + w < FLOOR.w) edge((x + w) * TILE - 2, y * TILE, h * TILE, false);
  }
  return walls;
}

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

export const FURNITURE: Furniture[] = [
  { kind: 'plant', at: { x: 0.7, y: 1.4 }, w: 10, h: 13, foot: 4 },
  { kind: 'shelf', at: { x: 5.3, y: 1.7 }, w: 18, h: 26, foot: 6, variant: 1 },
  { kind: 'plant', at: { x: 10.4, y: 1.3 }, w: 10, h: 13, foot: 4 },
  { kind: 'cooler', at: { x: 11.6, y: 1.6 }, w: 8, h: 15, foot: 4 },
  { kind: 'plant', at: { x: 16.4, y: 1.3 }, w: 10, h: 13, foot: 4 },
  { kind: 'bench', at: { x: 20, y: 5.7 }, w: 30, h: 12, foot: 8 },
  { kind: 'plant', at: { x: 21.4, y: 1.3 }, w: 10, h: 13, foot: 4 },
  { kind: 'fridge', at: { x: 0.6, y: 7.3 }, w: 14, h: 24, foot: 8 },
  { kind: 'coffee', at: { x: 4.3, y: 6.5 }, w: 10, h: 12, foot: 6 },
  { kind: 'sofa', at: { x: 2.5, y: 9.7 }, w: 40, h: 16, foot: 8 },
  { kind: 'plant', at: { x: 4.5, y: 9.75 }, w: 10, h: 13, foot: 4 },
  { kind: 'shelf', at: { x: 21.3, y: 7.7 }, w: 18, h: 26, foot: 6, variant: 3 },
  { kind: 'plant', at: { x: 17.6, y: 7.5 }, w: 10, h: 13, foot: 4 },
  { kind: 'reception', at: { x: 2.6, y: 12.3 }, w: 44, h: 14, foot: 9 },
  { kind: 'plant', at: { x: 0.6, y: 13.7 }, w: 10, h: 13, foot: 4 },
  { kind: 'plant', at: { x: 5.4, y: 13.7 }, w: 10, h: 13, foot: 4 },
  { kind: 'shelf', at: { x: 12.4, y: 11.6 }, w: 18, h: 26, foot: 6, variant: 2 },
  { kind: 'plant', at: { x: 7.6, y: 11.4 }, w: 10, h: 13, foot: 4 },
  // A lounge in the hall: a meeting table with chairs behind it.
  { kind: 'plant', at: { x: 6.5, y: 6.9 }, w: 10, h: 13, foot: 4 },
  { kind: 'plant', at: { x: 16.4, y: 9.7 }, w: 10, h: 13, foot: 4 },
  { kind: 'chair', at: { x: 9.6, y: 7.9 }, w: 14, h: 10, foot: 0 },
  { kind: 'chair', at: { x: 11, y: 7.9 }, w: 14, h: 10, foot: 0 },
  { kind: 'chair', at: { x: 12.4, y: 7.9 }, w: 14, h: 10, foot: 0 },
  { kind: 'meeting', at: { x: 11, y: 8.9 }, w: 52, h: 12, foot: 8 },
  { kind: 'rack', at: { x: 21.45, y: 11.85 }, w: 14, h: 28, foot: 8 },
  { kind: 'rack', at: { x: 21.45, y: 13.75 }, w: 14, h: 28, foot: 8 },
];

/** The part of the floor a piece of furniture stands on, in world pixels. */
export function footprint(f: { at: Point; w: number; foot: number }): Rect {
  return { x: f.at.x * TILE - f.w / 2, y: f.at.y * TILE - f.foot, w: f.w, h: f.foot };
}

/** Desks block the floor in front of the chair (world pixels); the seat itself stays free. */
export function deskFootprint(seat: Point): Rect {
  return { x: seat.x * TILE - 12, y: seat.y * TILE + 8, w: 24, h: 8 };
}

/** Every desk an agent could get: the core desk and three temp desks per role. */
export function allSeats(): Point[] {
  return (Object.keys(ROLE_ZONE) as AgentRole[]).flatMap((role) =>
    [0, 1, 2, 3].map((i) => deskOf(role, i)),
  );
}

export const OWNER_DESK_FOOT: Rect = {
  x: OWNER_DESK.x * TILE - 20,
  y: OWNER_DESK.y * TILE + 2,
  w: 40,
  h: 10,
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

export const SPOTS: Spot[] = [
  {
    id: 'coffee',
    feet: { x: 4.3, y: 6.95 },
    pose: 'stand',
    facing: 'back',
    stay: [4, 7],
    weight: 25,
    gives: 'mug',
  },
  {
    id: 'fridge',
    feet: { x: 1.5, y: 7.55 },
    pose: 'stand',
    facing: 'back',
    stay: [4, 8],
    weight: 8,
  },
  {
    id: 'sofa-1',
    feet: { x: 1.7, y: 9.55 },
    pose: 'sit',
    facing: 'front',
    stay: [20, 40],
    weight: 6,
    group: 'sofa',
    zBias: 4,
    breakSpot: true,
  },
  {
    id: 'sofa-2',
    feet: { x: 2.5, y: 9.55 },
    pose: 'sit',
    facing: 'front',
    stay: [20, 40],
    weight: 6,
    group: 'sofa',
    zBias: 4,
    breakSpot: true,
  },
  {
    id: 'sofa-3',
    feet: { x: 3.3, y: 9.55 },
    pose: 'sit',
    facing: 'front',
    stay: [20, 40],
    weight: 6,
    group: 'sofa',
    zBias: 4,
    breakSpot: true,
  },
  {
    id: 'lounge-1',
    feet: { x: 9.6, y: 8.15 },
    pose: 'sit',
    facing: 'front',
    stay: [15, 30],
    weight: 6,
    group: 'lounge',
    breakSpot: true,
  },
  {
    id: 'lounge-2',
    feet: { x: 11, y: 8.15 },
    pose: 'sit',
    facing: 'front',
    stay: [15, 30],
    weight: 6,
    group: 'lounge',
    breakSpot: true,
  },
  {
    id: 'lounge-3',
    feet: { x: 12.4, y: 8.15 },
    pose: 'sit',
    facing: 'front',
    stay: [15, 30],
    weight: 6,
    group: 'lounge',
    breakSpot: true,
  },
  {
    id: 'cooler-1',
    feet: { x: 12.3, y: 1.8 },
    pose: 'drink',
    facing: 'front',
    stay: [8, 16],
    weight: 10,
    group: 'cooler',
    breakSpot: true,
  },
  {
    id: 'cooler-2',
    feet: { x: 11.2, y: 2.3 },
    pose: 'drink',
    facing: 'front',
    stay: [8, 16],
    weight: 10,
    group: 'cooler',
    breakSpot: true,
  },
  {
    id: 'window-pm',
    feet: { x: 1.7, y: 0.75 },
    pose: 'stand',
    facing: 'back',
    stay: [8, 15],
    weight: 5,
  },
  {
    id: 'window-arch',
    feet: { x: 8.6, y: 0.75 },
    pose: 'stand',
    facing: 'back',
    stay: [8, 15],
    weight: 5,
  },
  {
    id: 'window-qa',
    feet: { x: 20.5, y: 0.75 },
    pose: 'stand',
    facing: 'back',
    stay: [8, 15],
    weight: 5,
  },
  {
    id: 'shelf-pm',
    feet: { x: 5.3, y: 2.05 },
    pose: 'stand',
    facing: 'back',
    stay: [6, 12],
    weight: 5,
  },
  {
    id: 'shelf-review',
    feet: { x: 20.3, y: 7.9 },
    pose: 'stand',
    facing: 'back',
    stay: [6, 12],
    weight: 5,
  },
  {
    id: 'hall-1',
    feet: { x: 7.5, y: 9.4 },
    pose: 'stand',
    facing: 'front',
    stay: [3, 6],
    weight: 4,
    group: 'hall',
  },
  {
    id: 'hall-2',
    feet: { x: 8.4, y: 9.6 },
    pose: 'stand',
    facing: 'front',
    stay: [3, 6],
    weight: 4,
    group: 'hall',
  },
  {
    id: 'hall-3',
    feet: { x: 14.6, y: 5.9 },
    pose: 'stand',
    facing: 'front',
    stay: [3, 6],
    weight: 4,
  },
];
