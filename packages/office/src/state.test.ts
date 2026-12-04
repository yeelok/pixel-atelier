import { createEvent, type AgentDto, type FactoryEvent, type RunDto } from '@pixel-atelier/events';
import { describe, expect, it } from 'vitest';

import {
  samplePlans,
  PLANS,
  breakSpot,
  deskOf,
  folderSlot,
  TILE,
  WALL_TILES,
  planFor,
  standardAt,
  toWorld,
  zoomFor,
  zoneOfStage,
  type Plan,
  type ZoneId,
} from './layout.js';
import { replaySchedule } from './replay.js';
import {
  applyEvent,
  countdown,
  daylight,
  emptyOffice,
  fromSnapshot,
  removeAgent,
  visibleBubble,
  type OfficeState,
} from './state.js';

const RUN = '01M8VWVKTPVK08GTF20N29YVH1';
const PROJECT = '01M8VWVKTFM2HDW6Q161T4KSKA';
const ctx = { runId: RUN, projectId: PROJECT };

const agent = (
  id: string,
  role: AgentDto['role'],
  status: AgentDto['status'] = 'idle',
): AgentDto => ({
  id,
  role,
  status,
  runId: null,
  task: null,
  temp: id.startsWith('temp-'),
});

const run = (stage: RunDto['stage'], extra: Partial<RunDto> = {}): RunDto => ({
  id: RUN,
  projectId: PROJECT,
  title: 'Recipe box',
  kind: 'greenfield',
  input: 'x',
  stage,
  resumeStage: null,
  pausedReason: null,
  branch: null,
  previewUrl: null,
  prUrl: null,
  clearedAt: null,
  usage: { costUsd: 0, durationMs: 0, turns: 0, inputTokens: 0, outputTokens: 0 },
  createdAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
  ...extra,
});

const play = (s: OfficeState, events: FactoryEvent[]) =>
  events.reduce((acc, e) => applyEvent(acc, e), s);

describe('office state from recorded events', () => {
  it('moves a folder through the rooms and onto the owner desk at gates', () => {
    let s = fromSnapshot({
      agents: [agent('pm', 'pm'), agent('engineer', 'engineer')],
      runs: [],
      projects: [],
      usage: null,
      deployments: [],
    });
    s = applyEvent(s, createEvent('run.created', { title: 'Recipe box', kind: 'greenfield' }, ctx));
    expect(s.folders[RUN]).toMatchObject({ zone: 'reception', atGate: false });

    s = play(s, [
      createEvent('run.stage_changed', { from: 'queued', to: 'spec' }, ctx),
      createEvent(
        'agent.status_changed',
        { status: 'working', task: 'Writing the spec' },
        { ...ctx, agentId: 'pm' },
      ),
      createEvent(
        'agent.tool_used',
        { tool: 'Write', summary: 'Writing spec.md' },
        { ...ctx, agentId: 'pm' },
      ),
    ]);
    expect(s.folders[RUN]?.zone).toBe('product');
    expect(s.agents.pm).toMatchObject({ status: 'working', task: 'Writing the spec', runId: RUN });
    expect(s.agents.pm?.monitor).toEqual(['> Writing spec.md']);

    s = play(s, [
      createEvent('run.stage_changed', { from: 'spec', to: 'gate_spec' }, ctx),
      createEvent('gate.opened', { gate: 'spec' }, ctx),
    ]);
    expect(s.folders[RUN]).toMatchObject({ zone: 'owner', atGate: true });
    expect(s.gateArrivals).toBe(1);

    s = play(s, [
      createEvent('gate.decided', { gate: 'spec', decision: 'approved' }, ctx),
      createEvent('run.stage_changed', { from: 'gate_spec', to: 'design' }, ctx),
    ]);
    expect(s.folders[RUN]).toMatchObject({ zone: 'architecture', atGate: false });

    s = play(s, [
      createEvent('tests.result', { passed: 3, failed: 1, skipped: 0, durationMs: 10 }, ctx),
    ]);
    expect(s.ciLamp).toBe('red');

    s = play(s, [
      createEvent('deploy.succeeded', { url: 'http://vm:41001', port: 41001 }, ctx),
      createEvent('run.stage_changed', { from: 'deploy', to: 'done' }, ctx),
    ]);
    expect(s.folders[RUN]).toBeUndefined();
    expect(s.shipped).toEqual([{ runId: RUN, title: 'Recipe box', url: 'http://vm:41001' }]);
    expect(s.celebrations).toHaveLength(1);
  });

  it('keeps a paused folder in the room it paused in', () => {
    let s = fromSnapshot({
      agents: [],
      runs: [run('build')],
      projects: [],
      usage: null,
      deployments: [],
    });
    s = applyEvent(
      s,
      createEvent('run.stage_changed', { from: 'build', to: 'paused', reason: 'stuck' }, ctx),
    );
    expect(s.folders[RUN]).toMatchObject({ zone: 'engineering', paused: true });
    const snap = fromSnapshot({
      agents: [],
      runs: [run('paused', { resumeStage: 'build' })],
      projects: [],
      usage: null,
      deployments: [],
    });
    expect(snap.folders[RUN]?.zone).toBe('engineering');
  });

  it('sends everyone to the break room on a usage limit and back after', () => {
    let s = fromSnapshot({
      agents: [agent('pm', 'pm'), agent('qa', 'qa')],
      runs: [],
      projects: [],
      usage: null,
      deployments: [],
    });
    s = play(s, [
      createEvent('usage.limit_hit', { resetsAt: '2026-12-03T16:00:00.000Z' }, {}),
      createEvent('agent.status_changed', { status: 'on_break' }, { agentId: 'pm' }),
      createEvent('agent.status_changed', { status: 'on_break' }, { agentId: 'qa' }),
    ]);
    expect(s.usage.limitHit).toBe(true);
    expect(Object.values(s.agents).map((a) => a.location)).toEqual(['break', 'break']);
    s = play(s, [
      createEvent('usage.resumed', {}, {}),
      createEvent('agent.status_changed', { status: 'idle' }, { agentId: 'pm' }),
    ]);
    expect(s.usage.limitHit).toBe(false);
    expect(s.agents.pm?.location).toBe('desk');
  });

  it('walks temp hires in and out', () => {
    let s = emptyOffice();
    s = applyEvent(
      s,
      createEvent('agent.hired', { role: 'engineer' }, { agentId: 'temp-engineer-1' }),
    );
    expect(s.agents['temp-engineer-1']).toMatchObject({
      role: 'engineer',
      temp: true,
      location: 'desk',
    });
    s = applyEvent(
      s,
      createEvent('agent.released', { role: 'engineer' }, { agentId: 'temp-engineer-1' }),
    );
    expect(s.agents['temp-engineer-1']?.location).toBe('leaving');
    expect(removeAgent(s, 'temp-engineer-1').agents).toEqual({});

    // A snapshot that no longer lists a temp hire also sends it out.
    const withTemp = applyEvent(
      emptyOffice(),
      createEvent('agent.hired', { role: 'qa' }, { agentId: 'temp-qa-1' }),
    );
    const after = fromSnapshot(
      { agents: [], runs: [], projects: [], usage: null, deployments: [] },
      withTemp,
    );
    expect(after.agents['temp-qa-1']?.location).toBe('leaving');
  });

  it('keeps bubbles and monitors across snapshot refreshes, and expires bubbles', () => {
    let s = fromSnapshot({
      agents: [agent('engineer', 'engineer', 'working')],
      runs: [],
      projects: [],
      usage: null,
      deployments: [],
    });
    s = applyEvent(
      s,
      createEvent(
        'agent.tool_used',
        { tool: 'Edit', summary: 'Editing page.tsx' },
        { agentId: 'engineer' },
      ),
      1000,
    );
    s = applyEvent(
      s,
      createEvent('agent.output', { chunk: 'line a\nline b\n\nline c' }, { agentId: 'engineer' }),
    );
    const refreshed = fromSnapshot(
      {
        agents: [agent('engineer', 'engineer', 'working')],
        runs: [],
        projects: [],
        usage: null,
        deployments: [],
      },
      s,
    );
    const eng = refreshed.agents.engineer;
    expect(eng?.monitor).toEqual(['> Editing page.tsx', 'line a', 'line b', 'line c']);
    expect(eng && visibleBubble(eng, 2000)).toBe('Editing page.tsx');
    expect(eng && visibleBubble(eng, 20_000)).toBeNull();
  });

  it('ignores events for unknown agents and runs', () => {
    const s = emptyOffice();
    expect(
      applyEvent(
        s,
        createEvent('agent.status_changed', { status: 'working' }, { agentId: 'janitor' }),
      ),
    ).toBe(s);
    expect(
      applyEvent(s, createEvent('gate.decided', { gate: 'spec', decision: 'approved' }, ctx))
        .folders,
    ).toEqual({});
  });
});

const deskZone = {
  pm: 'product',
  architect: 'architecture',
  engineer: 'engineering',
  qa: 'qa',
  reviewer: 'review',
  devops: 'ops',
} as const;

const inside = (p: { x: number; y: number }, r: { x: number; y: number; w: number; h: number }) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

describe('layout', () => {
  it('maps stages to rooms', () => {
    expect(zoneOfStage('build')).toBe('engineering');
    expect(zoneOfStage('gate_release')).toBe('owner');
    expect(zoneOfStage('paused', 'review')).toBe('review');
  });

  it.each(samplePlans())('places desks, spots and folders in their rooms ($id plan)', (plan) => {
    const inside = (p: { x: number; y: number }, z: ZoneId) => {
      const r = plan.zones[z].rect;
      return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
    };
    expect(inside(deskOf(plan, 'qa'), 'qa')).toBe(true);
    const room = {
      pm: 'product',
      architect: 'architecture',
      engineer: 'engineering',
      qa: 'qa',
      reviewer: 'review',
      devops: 'ops',
    } as const;
    for (const role of Object.keys(room) as (keyof typeof room)[]) {
      const r = plan.zones[room[role]].rect;
      // The core desk plus three temp hires per role fit in every room.
      const seats = [0, 1, 2, 3].map((i) => deskOf(plan, role, i));
      for (const [i, a] of seats.entries()) {
        // A desk is 1.5 tiles wide and stays inside its room.
        expect(a.x - 0.75).toBeGreaterThanOrEqual(r.x);
        expect(a.x + 0.75).toBeLessThanOrEqual(r.x + r.w);
        expect(inside(a, room[role])).toBe(true);
        for (const b of seats.slice(i + 1))
          expect(Math.abs(a.x - b.x) >= 1.5 || Math.abs(a.y - b.y) >= 1.2).toBe(true);
      }
    }
    for (let i = 0; i < 6; i++) expect(inside(breakSpot(plan, i), 'break')).toBe(true);
    for (let i = 0; i < 8; i++)
      expect(inside(folderSlot(plan, 'reception', i), 'reception')).toBe(true);
    expect(toWorld({ x: 1, y: 2 })).toEqual({ x: 16, y: 32 });
  });

  it.each(samplePlans())('fits every room on the floor without overlaps ($id plan)', (plan) => {
    const rooms = Object.values(plan.zones).map((z) => z.rect);
    for (const [i, a] of rooms.entries()) {
      expect(a.x >= 0 && a.y >= 0).toBe(true);
      expect(a.x + a.w <= plan.floor.w && a.y + a.h <= plan.floor.h).toBe(true);
      for (const b of rooms.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart).toBe(true);
      }
    }
    // The entrance is on the front edge below reception, and your desk is in your office.
    const rec = plan.zones.reception.rect;
    expect(plan.door.y).toBe(plan.floor.h);
    expect(plan.door.x > rec.x && plan.door.x < rec.x + rec.w).toBe(true);
    expect(inside(plan.ownerDesk, plan.zones.owner.rect)).toBe(true);
  });

  it('sizes the plan to fill the screen', () => {
    expect(planFor(1920, 1040).id).toBe('standard-34x14');
    expect(planFor(1280, 680).id).toBe('standard-40x17');
    expect(planFor(3440, 1380).id).toBe('standard-53x17');
    expect(planFor(1100, 900).id).toBe('standard');
    expect(planFor(1000, 960).id).toBe('standard-25x20');
    expect(planFor(390, 760).id).toBe('tall');
    // At its zoom, the floor and window wall cover the screen to within a tile each way.
    for (const [w, h] of [
      [1920, 1040],
      [1440, 860],
      [2560, 1380],
      [3440, 1380],
      [1000, 960],
      [768, 980],
    ] as const) {
      const plan = planFor(w, h);
      const tile = TILE * zoomFor(w, h);
      expect(plan.floor.w * tile).toBeLessThanOrEqual(w);
      expect(plan.floor.w * tile).toBeGreaterThan(w - tile);
      expect((plan.floor.h + WALL_TILES) * tile).toBeLessThanOrEqual(h);
      expect((plan.floor.h + WALL_TILES) * tile).toBeGreaterThan(h - tile);
    }
    // The same size gives the same plan object, so the scene isn't rebuilt.
    const from = planFor(1700, 900);
    expect(planFor(1701, 901, from)).toBe(from);
  });

  const stretched = samplePlans().filter((p) => p.id.startsWith('standard-'));

  it.each(stretched)('stretches the standard office keeping its layout ($id plan)', (plan) => {
    const base = PLANS.standard;
    const ids = Object.keys(base.zones) as ZoneId[];
    // Every pair of rooms keeps its order on both axes, and rooms that touched still touch.
    const order = (a: number, b: number) => Math.sign(a - b);
    for (const a of ids)
      for (const b of ids) {
        const [p, q] = [base.zones[a].rect, base.zones[b].rect];
        const [r, t] = [plan.zones[a].rect, plan.zones[b].rect];
        expect(order(p.x + p.w, q.x), `${a}/${b}`).toBe(order(r.x + r.w, t.x));
        expect(order(p.y + p.h, q.y), `${a}/${b}`).toBe(order(r.y + r.h, t.y));
        expect(order(p.x, q.x), `${a}/${b}`).toBe(order(r.x, t.x));
        expect(order(p.y, q.y), `${a}/${b}`).toBe(order(r.y, t.y));
      }
    // Rooms only grow.
    for (const id of ids) {
      expect(plan.zones[id].rect.w).toBeGreaterThanOrEqual(base.zones[id].rect.w);
      expect(plan.zones[id].rect.h).toBeGreaterThanOrEqual(base.zones[id].rect.h);
    }
  });

  it.each(stretched)('puts staff desks in the team rooms ($id plan)', (plan) => {
    const roles = ['pm', 'architect', 'engineer', 'qa', 'reviewer', 'devops'] as const;
    const teamRooms = roles.map((r) => plan.zones[deskZone[r]].rect);
    const desks = plan.staffDesks.map((d) => d.seat);
    for (const [k, a] of desks.entries()) {
      expect(teamRooms.some((r) => inside(a, r))).toBe(true);
      for (const b of desks.slice(k + 1))
        expect(Math.abs(a.x - b.x) >= 1.5 || Math.abs(a.y - b.y) >= 1.2).toBe(true);
    }
    // Desks in a room line up: one column pitch and one row pitch, through the team's desk.
    for (const r of roles) {
      const core = deskOf(plan, r);
      const room = plan.zones[deskZone[r]].rect;
      for (const a of desks.filter((q) => inside(q, room))) {
        const steps = [(a.x - core.x) / 2, (a.y - core.y) / 1.5];
        for (const k of steps) expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-6);
      }
    }
    for (const r of roles) {
      // Staff never take a team's own desk.
      const core = deskOf(plan, r);
      for (const a of desks)
        expect(Math.abs(a.x - core.x) >= 1.5 || Math.abs(a.y - core.y) >= 1.2).toBe(true);
    }
    if (plan.floor.w >= 40) expect(desks.length).toBeGreaterThanOrEqual(8);
  });

  it('adds no staff to the designed plans', () => {
    expect(PLANS.standard.staffDesks).toHaveLength(0);
    expect(PLANS.tall.staffDesks).toHaveLength(0);
  });
});

describe('growing the floor', () => {
  /** Everything a stretched plan adds, by id: furniture, spots and staff desks. */
  const added = (p: Plan) =>
    new Map<string, string>([
      ...p.furniture.flatMap((f): [string, string][] => (f.id ? [[f.id, f.kind]] : [])),
      ...p.spots.map((s): [string, string] => [s.id, s.pose]),
      ...p.staffDesks.map((d): [string, string] => [d.id, String(d.staffed)]),
    ]);

  it('only ever adds things as the floor gets wider or taller', () => {
    for (let w = 23; w <= 64; w++)
      for (let h = 14; h <= 30; h++) {
        const here = added(standardAt(w, h));
        for (const [w2, h2] of [
          [w + 1, h],
          [w, h + 1],
        ] as const) {
          if (w2 > 64 || h2 > 30) continue;
          const there = added(standardAt(w2, h2));
          for (const [id, what] of here)
            expect(
              there.get(id),
              `${id} on ${String(w)}x${String(h)}, not ${String(w2)}x${String(h2)}`,
            ).toBe(what);
        }
      }
  });

  it('keeps the rooms growing with the floor', () => {
    for (let w = 22; w < 64; w++) {
      const [a, b] = [standardAt(w, 16), standardAt(w + 1, 16)];
      for (const id of Object.keys(a.zones) as ZoneId[])
        expect(b.zones[id].rect.w).toBeGreaterThanOrEqual(a.zones[id].rect.w);
    }
    for (let h = 14; h < 30; h++) {
      const [a, b] = [standardAt(41, h), standardAt(41, h + 1)];
      for (const id of Object.keys(a.zones) as ZoneId[])
        expect(b.zones[id].rect.h).toBeGreaterThanOrEqual(a.zones[id].rect.h);
    }
  });

  it('keeps the base layout on a 2000-pixel-wide screen', () => {
    const p = standardAt(41, 16);
    const kinds = (zone: ZoneId) => {
      const r = p.zones[zone].rect;
      return p.furniture
        .filter(
          (f) => f.id && f.at.x > r.x && f.at.x < r.x + r.w && f.at.y > r.y && f.at.y <= r.y + r.h,
        )
        .map((f) => f.kind);
    };
    expect(kinds('owner')).toEqual(expect.arrayContaining(['tv', 'armchair']));
    expect(kinds('reception')).toContain('aquarium');
    expect(kinds('break')).toContain('tv');
    expect(p.furniture.map((f) => f.kind)).toEqual(expect.arrayContaining(['beanbag', 'pingpong']));
  });

  it('gives every TV the spots it is played from', () => {
    for (const p of [standardAt(41, 16), standardAt(60, 24), PLANS.tall]) {
      const tvs = p.furniture.filter((f) => f.kind === 'tv');
      const spots = new Set(p.spots.map((s) => s.id));
      for (const tv of tvs) {
        expect(tv.players?.length).toBeGreaterThan(0);
        for (const id of tv.players ?? []) expect(spots.has(id)).toBe(true);
      }
    }
  });
});

describe('clock and light', () => {
  it('formats the usage countdown', () => {
    const now = Date.parse('2026-12-03T14:30:00Z');
    expect(countdown('2026-12-03T16:00:00Z', now)).toBe('1h 30m');
    expect(countdown('2026-12-03T14:35:00Z', now)).toBe('5m');
    expect(countdown('2026-12-03T14:00:00Z', now)).toBe('any moment');
    expect(countdown(null, now)).toBeNull();
  });

  it('is dark at night and bright at noon', () => {
    expect(daylight(new Date(2026, 11, 3, 0, 0))).toBe(0);
    expect(daylight(new Date(2026, 11, 3, 12, 0))).toBeCloseTo(1);
  });
});

describe('replay', () => {
  it('orders events and squeezes long gaps', () => {
    const t0 = new Date('2026-12-03T00:00:00Z');
    const a = createEvent('run.created', { title: 'A', kind: 'greenfield' }, ctx, t0);
    const b = createEvent(
      'run.stage_changed',
      { from: 'queued', to: 'spec' },
      ctx,
      new Date(t0.getTime() + 5000),
    );
    const c = createEvent('gate.opened', { gate: 'spec' }, ctx, new Date(t0.getTime() + 3_600_000));
    const steps = replaySchedule([c, a, b], { speed: 10, maxGapMs: 1500 });
    expect(steps.map((s) => s.event.type)).toEqual([
      'run.created',
      'run.stage_changed',
      'gate.opened',
    ]);
    expect(steps.map((s) => s.delayMs)).toEqual([0, 500, 1500]);
  });
});
