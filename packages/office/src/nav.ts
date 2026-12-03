import {
  FEET,
  PLANS,
  TILE,
  allSeats,
  deskFootprint,
  footprint,
  ownerDeskFoot,
  partitions,
  type Plan,
  type Point,
  type Rect,
} from './layout.js';

/**
 * Walking routes across the floor. The floor is a grid of 4-pixel cells; walls, partitions
 * (except their doorways) and furniture block cells. Routes are A* with eight directions,
 * cheaper in the hall so people use the corridor, then straightened where the line is clear.
 *
 * Points in and out are agent positions in tiles (the same space as `deskOf`); the grid
 * checks the feet, which sit `FEET` pixels lower.
 */
export const CELL = 4;

export type Nav = {
  cols: number;
  rows: number;
  blocked: Uint8Array;
  /** Step cost multiplier per cell (the hall is cheaper). */
  cost: Float32Array;
};

function inZone(plan: Plan, x: number, y: number): boolean {
  return Object.values(plan.zones).some(
    (z) => x >= z.rect.x && x < z.rect.x + z.rect.w && y >= z.rect.y && y < z.rect.y + z.rect.h,
  );
}

export function buildNav(plan: Plan = PLANS.standard, extra: Rect[] = []): Nav {
  const COLS = (plan.floor.w * TILE) / CELL;
  const ROWS = (plan.floor.h * TILE) / CELL;
  const FLOOR = plan.floor;
  const DOOR = plan.door;
  const blocked = new Uint8Array(COLS * ROWS);
  const cost = new Float32Array(COLS * ROWS);
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const tx = ((c + 0.5) * CELL) / TILE;
      const ty = ((r + 0.5) * CELL) / TILE;
      cost[r * COLS + c] = inZone(plan, tx, ty) ? 1 : 0.7;
    }
  const block = (x: number, y: number, w: number, h: number) => {
    const c0 = Math.max(0, Math.floor(x / CELL));
    const r0 = Math.max(0, Math.floor(y / CELL));
    const c1 = Math.min(COLS - 1, Math.floor((x + w - 0.001) / CELL));
    const r1 = Math.min(ROWS - 1, Math.floor((y + h - 0.001) / CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) blocked[r * COLS + c] = 1;
  };
  // Outer walls: the sides, and the front edge except the entrance.
  block(0, 0, 4, FLOOR.h * TILE);
  block(FLOOR.w * TILE - 4, 0, 4, FLOOR.h * TILE);
  const front = FLOOR.h * TILE - 4;
  block(0, front, DOOR.x * TILE - TILE, 4);
  block(DOOR.x * TILE + TILE, front, FLOOR.w * TILE, 4);
  for (const w of partitions(plan)) {
    // The wall either side of the doorway (2 px thick).
    const [g0, g1] = w.gap;
    if (w.horizontal) {
      block(w.x, w.y, g0, 2);
      block(w.x + g1, w.y, w.len - g1, 2);
    } else {
      block(w.x, w.y, 2, g0);
      block(w.x, w.y + g1, 2, w.len - g1);
    }
  }
  for (const f of plan.furniture)
    if (f.foot > 0) {
      const r = footprint(f);
      block(r.x, r.y, r.w, r.h);
    }
  for (const s of [...allSeats(plan), ...plan.staffDesks.map((d) => d.seat)]) {
    const r = deskFootprint(s);
    block(r.x, r.y, r.w, r.h);
  }
  const od = ownerDeskFoot(plan);
  block(od.x, od.y, od.w, od.h);
  for (const r of extra) block(r.x, r.y, r.w, r.h);
  return { cols: COLS, rows: ROWS, blocked, cost };
}

type Cell = { c: number; r: number };

function cellOf(nav: Nav, p: Point): Cell {
  const c = Math.floor((p.x * TILE) / CELL);
  const r = Math.floor((p.y * TILE + FEET) / CELL);
  return { c: Math.min(nav.cols - 1, Math.max(0, c)), r: Math.min(nav.rows - 1, Math.max(0, r)) };
}

function centre(cell: Cell): Point {
  return { x: ((cell.c + 0.5) * CELL) / TILE, y: ((cell.r + 0.5) * CELL - FEET) / TILE };
}

const free = (nav: Nav, c: number, r: number) =>
  c >= 0 && r >= 0 && c < nav.cols && r < nav.rows && nav.blocked[r * nav.cols + c] === 0;

/** Whether an agent could stand here. */
export function walkable(nav: Nav, p: Point): boolean {
  const { c, r } = cellOf(nav, p);
  return free(nav, c, r);
}

/** A straight line between two cells crosses no blocked cell (and cuts no corner). */
function clear(nav: Nav, a: Cell, b: Cell): boolean {
  const n = Math.max(Math.abs(b.c - a.c), Math.abs(b.r - a.r)) * 2;
  for (let i = 1; i < n; i++) {
    const x = a.c + 0.5 + ((b.c - a.c) * i) / n;
    const y = a.r + 0.5 + ((b.r - a.r) * i) / n;
    // Check the cells under a 1-cell-wide body, so routes keep off wall corners.
    for (const [dx, dy] of [
      [-0.45, -0.45],
      [0.45, -0.45],
      [-0.45, 0.45],
      [0.45, 0.45],
    ] as const) {
      if (!free(nav, Math.floor(x + dx), Math.floor(y + dy))) return false;
    }
  }
  return true;
}

/** A small binary heap keyed by f-score. */
class Heap {
  private readonly items: number[] = [];
  constructor(private readonly f: Float64Array) {}
  get size(): number {
    return this.items.length;
  }
  push(i: number): void {
    const a = this.items;
    a.push(i);
    let k = a.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if ((this.f[a[p] ?? 0] ?? 0) <= (this.f[i] ?? 0)) break;
      a[k] = a[p] ?? 0;
      k = p;
    }
    a[k] = i;
  }
  pop(): number {
    const a = this.items;
    const top = a[0] ?? 0;
    const last = a.pop() ?? 0;
    if (a.length === 0) return top;
    let k = 0;
    for (;;) {
      const l = 2 * k + 1;
      if (l >= a.length) break;
      const r = l + 1;
      const m = r < a.length && (this.f[a[r] ?? 0] ?? 0) < (this.f[a[l] ?? 0] ?? 0) ? r : l;
      if ((this.f[a[m] ?? 0] ?? 0) >= (this.f[last] ?? 0)) break;
      a[k] = a[m] ?? 0;
      k = m;
    }
    a[k] = last;
    return top;
  }
}

const DIRS = [
  [1, 0, 10],
  [-1, 0, 10],
  [0, 1, 10],
  [0, -1, 10],
  [1, 1, 14],
  [1, -1, 14],
  [-1, 1, 14],
  [-1, -1, 14],
] as const;

/**
 * A walking route from `from` to `to`: waypoints after the start, ending exactly at `to`.
 * The start and goal cells may be blocked (a seat behind a desk, a sofa cushion). Returns
 * null when there is no way through.
 */
export function findPath(nav: Nav, from: Point, to: Point): Point[] | null {
  const s = cellOf(nav, from);
  const g = cellOf(nav, to);
  if (s.c === g.c && s.r === g.r) return [to];
  const n = nav.cols * nav.rows;
  const idx = (c: number, r: number) => r * nav.cols + c;
  const start = idx(s.c, s.r);
  const goal = idx(g.c, g.r);
  const gScore = new Float64Array(n).fill(Infinity);
  const fScore = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const h = (c: number, r: number) => {
    const dx = Math.abs(c - g.c);
    const dy = Math.abs(r - g.r);
    // Octile distance at the cheapest (hall) rate keeps the heuristic admissible.
    return 0.7 * (10 * Math.max(dx, dy) + 4 * Math.min(dx, dy));
  };
  const open = (c: number, r: number) => {
    const i = idx(c, r);
    return i === start || i === goal || free(nav, c, r);
  };
  gScore[start] = 0;
  fScore[start] = h(s.c, s.r);
  const heap = new Heap(fScore);
  heap.push(start);
  let found = false;
  while (heap.size > 0) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    if (cur === goal) {
      found = true;
      break;
    }
    closed[cur] = 1;
    const c = cur % nav.cols;
    const r = (cur - c) / nav.cols;
    for (const [dc, dr, step] of DIRS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= nav.cols || nr >= nav.rows || !open(nc, nr)) continue;
      // No cutting corners past a wall.
      if (dc !== 0 && dr !== 0 && (!open(c + dc, r) || !open(c, r + dr))) continue;
      const ni = idx(nc, nr);
      if (closed[ni]) continue;
      const t = (gScore[cur] ?? 0) + step * (nav.cost[ni] ?? 1);
      if (t < (gScore[ni] ?? Infinity)) {
        gScore[ni] = t;
        fScore[ni] = t + h(nc, nr);
        came[ni] = cur;
        heap.push(ni);
      }
    }
  }
  if (!found) return null;
  const cells: Cell[] = [];
  for (let i = goal; i !== -1; i = came[i] ?? -1) {
    const c = i % nav.cols;
    cells.push({ c, r: (i - c) / nav.cols });
  }
  cells.reverse();
  // String-pull: from each kept cell, jump to the furthest cell still in clear sight.
  const kept: Cell[] = [];
  let i = 0;
  while (i < cells.length - 1) {
    let j = cells.length - 1;
    const a = cells[i];
    if (!a) break;
    while (j > i + 1) {
      const b = cells[j];
      if (b && clear(nav, a, b)) break;
      j--;
    }
    const b = cells[j];
    if (b) kept.push(b);
    i = j;
  }
  // The goal replaces its cell's centre, unless it lies off the grid (the entrance, past the
  // front edge): then walk to the edge cell first, so the last stretch can't clip a wall.
  const offGrid =
    to.x * TILE < 0 ||
    to.x * TILE >= nav.cols * CELL ||
    to.y * TILE + FEET < 0 ||
    to.y * TILE + FEET >= nav.rows * CELL;
  const points = (offGrid ? kept : kept.slice(0, -1)).map(centre);
  points.push(to);
  return points;
}

/** Length of a route in tiles, from `from`. */
export function routeLength(from: Point, route: Point[]): number {
  let len = 0;
  let prev = from;
  for (const p of route) {
    len += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  return len;
}
