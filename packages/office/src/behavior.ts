import type { AgentStatus } from '@pixel-atelier/events';

import {
  FEET,
  PLANS,
  TILE,
  breakSpot,
  type Plan as FloorPlan,
  type Point,
  type Spot,
} from './layout.js';
import { buildNav, findPath, type Nav } from './nav.js';
import { hash, rng, type Facing, type Pose } from './sprites.js';

/**
 * What each person on the floor is doing from moment to moment (pure; no DOM, no Pixi).
 *
 * The office state says where an agent *should* be: its desk, the break room or the door.
 * This adds life on top. Agents type while they work. When idle they doze at their desk, and
 * now and then get up: coffee, the water cooler, the lounge, the sofa, a window, a bookshelf.
 * There they chat with whoever else is around. When work arrives they hurry back.
 * Every agent's habits (how restless, how fast, how long it sits) come from its id, so the
 * office is the same on every screen.
 */

export type AgentInput = {
  id: string;
  status: AgentStatus;
  location: 'desk' | 'break' | 'leaving';
  /** A deploy just landed: everyone at a desk cheers. */
  cheer?: boolean;
};

/** One frame of one person: where to draw it and how. */
export type Moment = {
  /** Position in tiles (feet are `FEET` pixels lower). */
  pos: Point;
  pose: Pose;
  frame: number;
  facing: Facing;
  seated: boolean;
  carry: boolean;
  blink: boolean;
  /** Breathing: 0 or −1 pixel. */
  breath: number;
  /** Extra depth (pixels) so a seated person is drawn over a sofa. */
  zBias: number;
  /** A line of small talk, while chatting with someone. */
  talk: string | null;
  walking: boolean;
  /** At its own desk (seated). */
  atDesk: boolean;
  /** A freshly made coffee steams on the desk. */
  mug: boolean;
  /** A leaving agent reached the door. */
  gone: boolean;
};

/** Speeds in tiles per second. */
const SPEED = { stroll: 1.6, commute: 2.3, hurry: 2.6 };
/** Pixels walked per animation frame (a stride is four frames). */
const STRIDE_PX = 6;
const ARRIVE = 0.02;
const CHAT_TURN = 1.6;
const CHAT_TURNS = 4;
const CHAT_PAUSE = 10;

/** Small talk, all original. */
export const QUIPS = [
  'Coffee is fresh!',
  'Ship it?',
  'Tests green?',
  'Who broke main?',
  'Nice PR!',
  'Lunch later?',
  'It works on mine',
  'One more refactor',
  'Rubber duck time',
  'Did you try a restart?',
  'Docs updated!',
  'Love that font',
  'Standup at 10?',
  'Off by one again',
  'LGTM',
  'Cache it!',
] as const;

type Plan =
  | { kind: 'desk' }
  | { kind: 'trip'; spot: Spot; arrived: boolean; until: number }
  | { kind: 'home'; carry: boolean }
  | { kind: 'break'; spot: Spot | null; index: number }
  | { kind: 'leave' };

type Mind = {
  id: string;
  seat: Point;
  pos: Point;
  rand: () => number;
  /** Chance (0–1) of getting up when an idle stint at the desk ends. */
  restless: number;
  pace: number;
  phase: number;
  blinkEvery: number;
  plan: Plan;
  route: Point[];
  speed: number;
  /** When to next think about leaving the desk (seconds). */
  nextTrip: number;
  /** When it sat down at its desk. */
  satAt: number;
  /** When its current mug of coffee was put on the desk. */
  mugAt: number;
  carry: boolean;
  walked: number;
  facing: Facing;
  status: AgentStatus;
  gone: boolean;
};

const between = (r: () => number, [a, b]: [number, number]) => a + r() * (b - a);
const toPos = (feet: Point): Point => ({ x: feet.x, y: feet.y - FEET / TILE });

export class Crowd {
  private readonly minds = new Map<string, Mind>();
  /** Spot id → the agent using or heading to it. */
  private readonly claims = new Map<string, string>();
  private readonly chats = new Map<string, { since: number; seed: number }>();
  private time = 0;

  private readonly nav: Nav;

  constructor(
    /** The floor plan everyone walks around. */
    readonly layout: FloorPlan = PLANS.standard,
    nav?: Nav,
    /** `wander: false` keeps idle agents at their desks (for reduced motion). */
    private readonly opts: { wander?: boolean } = {},
  ) {
    this.nav = nav ?? buildNav(layout);
  }

  get now(): number {
    return this.time;
  }

  has(id: string): boolean {
    return this.minds.has(id);
  }

  /** A new person: sitting at `seat`, or walking in from `from` (temps use the door). */
  add(id: string, seat: Point, from: Point = seat): void {
    const r = rng(hash(id));
    const m: Mind = {
      id,
      seat,
      pos: { ...from },
      rand: r,
      restless: 0.35 + r() * 0.4,
      pace: 0.85 + r() * 0.35,
      phase: r() * 10,
      blinkEvery: 3 + r() * 2.5,
      plan: { kind: 'desk' },
      route: [],
      speed: SPEED.commute,
      nextTrip: this.time + 4 + r() * 12,
      satAt: this.time,
      mugAt: -Infinity,
      carry: false,
      walked: 0,
      facing: 'front',
      status: 'idle',
      gone: false,
    };
    this.minds.set(id, m);
    if (dist(from, seat) > ARRIVE) this.go(m, seat, SPEED.commute);
  }

  remove(id: string): void {
    this.minds.delete(id);
    this.release(id);
  }

  /** The spot an agent holds, if any (for tests and the side panel). */
  spotOf(id: string): string | null {
    for (const [spot, who] of this.claims) if (who === id) return spot;
    return null;
  }

  /** Whether someone has arrived at a spot and is using it (not just on the way). */
  using(spotId: string): boolean {
    const m = this.minds.get(this.claims.get(spotId) ?? '');
    if (!m || m.route.length > 0) return false;
    const spot = m.plan.kind === 'trip' || m.plan.kind === 'break' ? m.plan.spot : null;
    return spot?.id === spotId && dist(m.pos, toPos(spot.feet)) <= ARRIVE;
  }

  /** Advance everyone by `dt` seconds. */
  step(dt: number, agents: AgentInput[]): void {
    this.time += dt;
    const breakers = agents.filter((a) => a.location === 'break').map((a) => a.id);
    for (const a of agents) {
      const m = this.minds.get(a.id);
      if (!m) continue;
      this.decide(m, a, breakers.indexOf(a.id));
      this.move(m, dt);
    }
  }

  /** How to draw one agent right now. */
  look(id: string, input?: AgentInput): Moment | null {
    const m = this.minds.get(id);
    if (!m) return null;
    const t = this.time + m.phase;
    const walking = m.route.length > 0;
    const atDesk = !walking && m.plan.kind === 'desk' && dist(m.pos, m.seat) <= ARRIVE;
    let pose: Pose = 'stand';
    let frame = 0;
    let seated = false;
    let facing: Facing = 'front';
    let zBias = 0;
    if (walking) {
      pose = 'walk';
      frame = Math.floor(m.walked / STRIDE_PX) % 4;
      facing = m.facing;
    } else if (atDesk) {
      seated = true;
      if (input?.cheer) {
        pose = 'cheer';
        frame = Math.floor(t / 0.25) % 2;
      } else
        switch (m.status) {
          case 'working':
            pose = 'type';
            frame = Math.floor(t / 0.13) % 4;
            break;
          case 'thinking':
          case 'stuck':
            pose = 'think';
            break;
          case 'waiting':
            pose = 'hand';
            break;
          case 'idle':
          case 'on_break':
            // A sip of the coffee it just fetched, then a nap.
            pose = this.time - m.mugAt < 12 ? 'drink' : this.time - m.satAt > 8 ? 'sleep' : 'sit';
            break;
        }
    } else if (m.plan.kind === 'trip' || m.plan.kind === 'break') {
      const spot = m.plan.spot;
      if (spot) {
        pose = spot.pose;
        seated = spot.pose === 'sit';
        facing = spot.facing;
        zBias = spot.zBias ?? 0;
      } else pose = 'drink';
    }
    const still = !walking && pose !== 'sleep';
    return {
      pos: { ...m.pos },
      pose,
      frame,
      facing,
      seated,
      carry: m.carry,
      blink: still && t % m.blinkEvery < 0.14,
      breath: !walking && t % 4.5 >= 2.25 ? -1 : 0,
      zBias,
      talk: walking ? null : this.talkOf(m),
      walking,
      atDesk,
      mug: this.time - m.mugAt < 120,
      gone: m.gone,
    };
  }

  // ---------- decisions ----------

  private decide(m: Mind, a: AgentInput, breakIndex: number): void {
    const was = m.status;
    m.status = a.status;
    if (a.location === 'leaving') {
      if (m.plan.kind !== 'leave') {
        this.release(m.id);
        m.plan = { kind: 'leave' };
        this.go(m, this.layout.door, SPEED.commute);
      } else if (m.route.length === 0) m.gone = true;
      return;
    }
    if (a.location === 'break') {
      if (m.plan.kind !== 'break') {
        this.release(m.id);
        const spot = this.freeSpot(m, (s) => s.breakSpot === true);
        m.plan = { kind: 'break', spot, index: breakIndex };
        if (spot) this.claims.set(spot.id, m.id);
        this.go(m, spot ? toPos(spot.feet) : breakSpot(this.layout, breakIndex), SPEED.commute);
      }
      return;
    }
    if (m.plan.kind === 'home' && m.route.length === 0) {
      m.plan = { kind: 'desk' };
      m.satAt = this.time;
      m.nextTrip = this.time + 12 + m.rand() * 18;
      if (m.carry) {
        m.carry = false;
        m.mugAt = this.time;
      }
    }
    const busy = a.status !== 'idle' && a.status !== 'on_break';
    if (busy) {
      // Work arrived: back to the desk at a brisk walk (not a run), if out and about.
      if (m.plan.kind !== 'desk' && m.plan.kind !== 'home') {
        this.release(m.id);
        m.plan = { kind: 'home', carry: m.carry };
        this.go(m, m.seat, SPEED.hurry);
      } else if (m.plan.kind === 'home' && m.speed < SPEED.hurry * m.pace) {
        m.speed = SPEED.hurry * m.pace;
      }
      return;
    }
    if (was !== a.status && m.plan.kind === 'desk') {
      // Just finished something: sit a while before wandering.
      m.satAt = this.time;
      m.nextTrip = this.time + 6 + m.rand() * 10;
    }
    switch (m.plan.kind) {
      case 'break':
      case 'leave':
        // Back from a break.
        this.release(m.id);
        m.plan = { kind: 'home', carry: false };
        this.go(m, m.seat, SPEED.commute);
        return;
      case 'home':
        return;
      case 'trip': {
        const plan = m.plan;
        if (!plan.arrived && m.route.length === 0) {
          plan.arrived = true;
          plan.until = this.time + between(m.rand, plan.spot.stay);
        } else if (plan.arrived && this.time >= plan.until) {
          this.release(m.id);
          const carry = plan.spot.gives === 'mug';
          m.carry = carry;
          m.plan = { kind: 'home', carry };
          this.go(m, m.seat, SPEED.stroll);
        }
        return;
      }
      case 'desk':
        if (m.route.length > 0 || this.time < m.nextTrip || this.opts.wander === false) return;
        if (m.rand() < m.restless) {
          const spot = this.freeSpot(m, () => true);
          if (spot) {
            this.claims.set(spot.id, m.id);
            m.plan = { kind: 'trip', spot, arrived: false, until: 0 };
            this.go(m, toPos(spot.feet), SPEED.stroll);
            return;
          }
        }
        m.nextTrip = this.time + 10 + m.rand() * 15;
        return;
    }
  }

  /** A weighted pick among spots nobody holds. */
  private freeSpot(m: Mind, ok: (s: Spot) => boolean): Spot | null {
    const options = this.layout.spots.filter((s) => ok(s) && !this.claims.has(s.id));
    const total = options.reduce((n, s) => n + s.weight, 0);
    if (total <= 0) return null;
    let x = m.rand() * total;
    for (const s of options) {
      x -= s.weight;
      if (x <= 0) return s;
    }
    return options.at(-1) ?? null;
  }

  private release(id: string): void {
    for (const [spot, who] of this.claims) if (who === id) this.claims.delete(spot);
  }

  private go(m: Mind, to: Point, speed: number): void {
    m.route = findPath(this.nav, m.pos, to) ?? [to];
    m.speed = speed * m.pace;
  }

  // ---------- movement ----------

  private move(m: Mind, dt: number): void {
    let budget = m.speed * dt;
    while (budget > 0 && m.route.length > 0) {
      const next = m.route[0];
      if (!next) break;
      const dx = next.x - m.pos.x;
      const dy = next.y - m.pos.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-6) m.facing = dy < 0 && Math.abs(dy) > Math.abs(dx) ? 'back' : 'front';
      if (d <= budget) {
        m.pos = { ...next };
        m.route.shift();
        budget -= d;
        m.walked += d * TILE;
      } else {
        m.pos = { x: m.pos.x + (dx / d) * budget, y: m.pos.y + (dy / d) * budget };
        m.walked += budget * TILE;
        budget = 0;
      }
    }
  }

  // ---------- small talk ----------

  /** People at spots of one group take turns saying a line, then fall quiet for a bit. */
  private talkOf(m: Mind): string | null {
    const plan = m.plan;
    const spot =
      plan.kind === 'trip' && plan.arrived ? plan.spot : plan.kind === 'break' ? plan.spot : null;
    if (!spot?.group) return null;
    const members = this.layout.spots
      .filter((s) => s.group === spot.group)
      .map((s) => this.claims.get(s.id))
      .filter((id): id is string => {
        if (!id) return false;
        const other = this.minds.get(id);
        return other !== undefined && other.route.length === 0;
      })
      .sort();
    if (members.length < 2) {
      this.chats.delete(spot.group);
      return null;
    }
    let chat = this.chats.get(spot.group);
    if (!chat) {
      chat = { since: this.time, seed: hash(members.join()) };
      this.chats.set(spot.group, chat);
    }
    const elapsed = this.time - chat.since;
    const cycle = CHAT_TURNS * CHAT_TURN + CHAT_PAUSE;
    const round = Math.floor(elapsed / cycle);
    const turn = Math.floor((elapsed % cycle) / CHAT_TURN);
    if (turn >= CHAT_TURNS) return null;
    const speaker = members[(turn + round) % members.length];
    if (speaker !== m.id) return null;
    return QUIPS[(chat.seed + round * CHAT_TURNS + turn) % QUIPS.length] ?? null;
  }
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
