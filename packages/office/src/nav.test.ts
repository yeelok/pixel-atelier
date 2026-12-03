import { describe, expect, it } from 'vitest';

import {
  samplePlans,
  FEET,
  PLANS,
  TILE,
  allSeats,
  breakSpot,
  deskOf,
  standardAt,
  type Plan,
  type Point,
} from './layout.js';
import { CELL, buildNav, findPath, walkable, type Nav } from './nav.js';

const nav = buildNav(PLANS.standard);
// Routing every desk to every spot is slow on big floors: check the shapes that differ.
const plans = [
  PLANS.standard,
  standardAt(34, 14),
  standardAt(41, 15),
  standardAt(40, 17),
  standardAt(53, 17),
  standardAt(25, 20),
  standardAt(22, 26),
  PLANS.tall,
];
const toPos = (feet: Point): Point => ({ x: feet.x, y: feet.y - FEET / TILE });

/** Every short step along a route stays on walkable floor (start and goal excepted). */
function walksClear(from: Point, route: Point[], grid: Nav = nav): boolean {
  let prev = from;
  for (const [i, p] of route.entries()) {
    const steps = Math.ceil((Math.hypot(p.x - prev.x, p.y - prev.y) * TILE) / 1);
    for (let k = 1; k < steps; k++) {
      const q = {
        x: prev.x + ((p.x - prev.x) * k) / steps,
        y: prev.y + ((p.y - prev.y) * k) / steps,
      };
      const nearEnd =
        Math.hypot((q.x - from.x) * TILE, (q.y - from.y) * TILE) < CELL * 1.5 ||
        (i === route.length - 1 && Math.hypot((q.x - p.x) * TILE, (q.y - p.y) * TILE) < CELL * 1.5);
      if (!nearEnd && !walkable(grid, q)) return false;
    }
    prev = p;
  }
  return true;
}

describe('nav', () => {
  it('blocks partitions but leaves doorways open', () => {
    // The product/architecture partition at x = 6 tiles: solid near the top, open mid-way.
    expect(walkable(nav, toPos({ x: 6.05, y: 0.6 }))).toBe(false);
    expect(walkable(nav, toPos({ x: 6.05, y: 2.5 }))).toBe(true);
    // Furniture blocks the floor it stands on.
    expect(walkable(nav, toPos({ x: 11, y: 8.6 }))).toBe(false);
    // Open hall floor.
    expect(walkable(nav, toPos({ x: 8, y: 7 }))).toBe(true);
  });

  it.each(plans)(
    'routes every desk to every spot and the door ($id plan)',
    (plan: Plan) => {
      const grid = buildNav(plan);
      const goals = [
        ...plan.spots.map((s) => toPos(s.feet)),
        breakSpot(plan, 0),
        breakSpot(plan, 4),
        plan.door,
      ];
      for (const seat of [...allSeats(plan), ...plan.staffDesks.map((d) => d.seat)])
        for (const goal of goals) {
          const route = findPath(grid, seat, goal);
          const what = `${plan.id}: ${JSON.stringify(seat)} → ${JSON.stringify(goal)}`;
          expect(route, what).not.toBeNull();
          expect(route?.at(-1)).toEqual(goal);
          expect(walksClear(seat, route ?? [], grid), what).toBe(true);
        }
      // Thousands of routes: a few seconds alone, longer when the whole check runs at once.
    },
    30_000,
  );

  it('goes round a partition instead of through it', () => {
    // From the architecture room to the review desk, the straight line crosses glass.
    const from = deskOf(PLANS.standard, 'architect');
    const to = deskOf(PLANS.standard, 'reviewer');
    const route = findPath(nav, from, to) ?? [];
    expect(route.length).toBeGreaterThan(1);
    expect(walksClear(from, route)).toBe(true);
  });

  it.each(samplePlans())('keeps every spot on reachable floor ($id plan)', (plan: Plan) => {
    const grid = buildNav(plan);
    for (const s of plan.spots) {
      expect(findPath(grid, toPos(s.feet), plan.door), `${plan.id}: ${s.id}`).not.toBeNull();
    }
  });

  it.each(samplePlans())('draws people in front of the seat they sit on ($id plan)', (plan) => {
    // The renderer sorts furniture by its base (pixels) and people by their feet plus `zBias`.
    const seats = plan.furniture.filter((f) => ['sofa', 'armchair', 'beanbag'].includes(f.kind));
    let checked = 0;
    for (const s of plan.spots.filter((sp) => sp.pose === 'sit')) {
      const under = seats.filter(
        (f) =>
          Math.abs(f.at.x - s.feet.x) < f.w / TILE / 2 &&
          f.at.y - s.feet.y >= 0 &&
          f.at.y - s.feet.y <= 0.5,
      );
      for (const f of under) {
        checked++;
        expect(Math.round(s.feet.y * TILE) + (s.zBias ?? 0), `${plan.id}: ${s.id}`).toBeGreaterThan(
          f.at.y * TILE,
        );
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
