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
  if (tempIndex === 0) return { x: c.x - 0.5, y: c.y - 0.6 };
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
