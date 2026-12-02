// Pixi's event system is a side-effect import; bundlers may drop it without this line.
import 'pixi.js/events';
import { Application, Container, Graphics, Rectangle, Text, TextStyle } from 'pixi.js';

import {
  DOOR,
  FLOOR,
  OWNER_DESK,
  ROLE_COLOR,
  ROLE_LABEL,
  ROLE_ZONE,
  TILE,
  ZONES,
  breakSpot,
  deskOf,
  folderSlot,
  iso,
  type Point,
  type ZoneId,
} from './layout.js';
import {
  countdown,
  daylight,
  visibleBubble,
  type OfficeAgent,
  type OfficeFolder,
  type OfficeState,
} from './state.js';

/**
 * PixiJS renderer for the office (FR-021). It only draws an OfficeState: all logic lives in the
 * pure state module. Art is placeholder blocks until the AI sprites exist (Q-007); swapping in
 * sprites only touches the `draw*` helpers here.
 */
export type OfficeSelection =
  { kind: 'agent'; id: string } | { kind: 'folder'; runId: string } | { kind: 'owner' };

export type RendererOptions = {
  onSelect?: (s: OfficeSelection) => void;
  /** A leaving temp hire reached the door. */
  onAgentGone?: (id: string) => void;
  reducedMotion?: boolean;
};

const WALK_SPEED = 3; // tiles per second
const FONT = 'ui-monospace, Menlo, Consolas, monospace';
const STATUS_COLOR: Record<OfficeAgent['status'], number> = {
  working: 0x40c057,
  thinking: 0xfab005,
  waiting: 0x339af0,
  stuck: 0xfa5252,
  idle: 0xdee2e6,
  on_break: 0xfab005,
};

const text = (value: string, size: number, fill: number, weight: 'normal' | 'bold' = 'normal') =>
  new Text({
    text: value,
    style: new TextStyle({ fontFamily: FONT, fontSize: size, fill, fontWeight: weight }),
    resolution: 3,
  });

/** Draw an isometric box with its base centred on `p` (tile coords). Sizes are in tiles. */
function isoBox(g: Graphics, p: Point, w: number, d: number, h: number, color: number): void {
  const a = iso({ x: p.x - w / 2, y: p.y - d / 2 });
  const b = iso({ x: p.x + w / 2, y: p.y - d / 2 });
  const c = iso({ x: p.x + w / 2, y: p.y + d / 2 });
  const e = iso({ x: p.x - w / 2, y: p.y + d / 2 });
  const up = h * TILE.h;
  const shade = (k: number) => {
    const r = Math.round(((color >> 16) & 0xff) * k);
    const gg = Math.round(((color >> 8) & 0xff) * k);
    const bb = Math.round((color & 0xff) * k);
    return (r << 16) | (gg << 8) | bb;
  };
  // left face, right face, top
  g.poly([e.x, e.y - up, c.x, c.y - up, c.x, c.y, e.x, e.y]).fill(shade(0.75));
  g.poly([c.x, c.y - up, b.x, b.y - up, b.x, b.y, c.x, c.y]).fill(shade(0.6));
  g.poly([a.x, a.y - up, b.x, b.y - up, c.x, c.y - up, e.x, e.y - up]).fill(color);
}

function tile(g: Graphics, x: number, y: number, color: number, alpha = 1): void {
  const p0 = iso({ x, y });
  const p1 = iso({ x: x + 1, y });
  const p2 = iso({ x: x + 1, y: y + 1 });
  const p3 = iso({ x, y: y + 1 });
  g.poly([p0.x, p0.y, p1.x, p1.y, p2.x, p2.y, p3.x, p3.y]).fill({ color, alpha });
}

function parseColor(css: string): number {
  if (css.startsWith('#')) return Number.parseInt(css.slice(1, 7), 16);
  const m = /hsl\((\d+)\s+(\d+)%\s+(\d+)%\)/.exec(css);
  if (!m) return 0x868e96;
  const h = Number(m[1]) / 360;
  const s = Number(m[2]) / 100;
  const l = Number(m[3]) / 100;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

type AgentSprite = {
  root: Container;
  body: Graphics;
  light: Graphics;
  ring: Graphics;
  bubble: Container;
  bubbleBg: Graphics;
  bubbleText: Text;
  monitor: Container;
  monitorScreen: Graphics;
  monitorText: Text;
  pos: Point;
  phase: number;
};

type FolderSprite = {
  root: Container;
  card: Graphics;
  glow: Graphics;
  pos: Point;
  color: string;
  paused: boolean;
};

export class OfficeRenderer {
  private state: OfficeState | null = null;
  private readonly world = new Container();
  private readonly floor = new Container();
  private readonly actors = new Container();
  private readonly overlay = new Container();
  private readonly night = new Graphics();
  private readonly agents = new Map<string, AgentSprite>();
  private readonly folders = new Map<string, FolderSprite>();
  private readonly leds = new Graphics();
  private readonly ciLamp = new Graphics();
  private readonly clockText = text('', 11, 0xf8f9fa, 'bold');
  private readonly tvText = text('', 9, 0x8ce99a);
  private readonly fameText = text('', 8, 0x343a40);
  private readonly confetti: { g: Graphics; vx: number; vy: number; life: number }[] = [];
  private seenCelebrations = new Set<string>();
  private selected: OfficeSelection | null = null;
  private followId: string | null = null;
  private time = 0;
  private drag: { x: number; y: number; wx: number; wy: number } | null = null;
  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = this.app.canvas.getBoundingClientRect();
    this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  private constructor(
    private readonly app: Application,
    private readonly el: HTMLElement,
    private readonly opts: RendererOptions,
  ) {}

  static async create(el: HTMLElement, opts: RendererOptions = {}): Promise<OfficeRenderer> {
    const app = new Application();
    await app.init({
      resizeTo: el,
      backgroundAlpha: 0,
      antialias: false,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    app.canvas.setAttribute('aria-hidden', 'true');
    el.appendChild(app.canvas);
    const r = new OfficeRenderer(app, el, opts);
    r.build();
    return r;
  }

  /** Show a new state. Cheap: sprites are reused and animate towards their new places. */
  update(state: OfficeState): void {
    this.state = state;
    this.syncAgents(state);
    this.syncFolders(state);
    for (const c of state.celebrations) {
      const key = `${c.runId}:${String(c.at)}`;
      if (!this.seenCelebrations.has(key)) {
        this.seenCelebrations.add(key);
        if (Date.now() - c.at < 10_000) this.burst(ZONES.ops.rect);
      }
    }
    this.fameText.text =
      state.shipped.length === 0
        ? 'Wall of fame\n(nothing shipped yet)'
        : `Wall of fame\n${state.shipped
            .slice(-5)
            .map((s) => `★ ${s.title.slice(0, 18)}`)
            .join('\n')}`;
  }

  select(s: OfficeSelection | null): void {
    this.selected = s;
  }

  /** Keep the camera on one agent (office-view.md §4), or null to stop. */
  follow(id: string | null): void {
    this.followId = id;
  }

  /** Quick-jump to a room. */
  focusZone(id: ZoneId): void {
    const r = ZONES[id].rect;
    const c = iso({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    this.world.scale.set(1.8);
    this.world.position.set(
      this.app.screen.width / 2 - c.x * 1.8,
      this.app.screen.height / 2 - c.y * 1.8,
    );
  }

  fit(): void {
    const left = -FLOOR.h * (TILE.w / 2);
    const right = FLOOR.w * (TILE.w / 2);
    const top = -3 * TILE.h;
    const bottom = (FLOOR.w + FLOOR.h) * (TILE.h / 2);
    const s =
      Math.min(this.app.screen.width / (right - left), this.app.screen.height / (bottom - top)) *
      0.94;
    this.world.scale.set(Math.min(s, 2));
    this.world.position.set(
      this.app.screen.width / 2 - ((left + right) / 2) * this.world.scale.x,
      this.app.screen.height / 2 - ((top + bottom) / 2) * this.world.scale.y,
    );
  }

  destroy(): void {
    this.app.canvas.removeEventListener('wheel', this.onWheel);
    this.app.destroy({ removeView: true }, { children: true });
  }

  // ---------- setup ----------

  private build(): void {
    const stage = this.app.stage;
    stage.addChild(this.world, this.night);
    this.world.addChild(this.floor, this.actors, this.overlay);
    this.actors.sortableChildren = true;
    // The stage is interactive, and Pixi passes that mode down to children: anything decorative
    // must opt out, or it swallows clicks meant for agents and folders behind it.
    for (const c of [this.floor, this.overlay, this.night, this.leds, this.ciLamp])
      c.eventMode = 'none';
    this.drawFloor();
    this.drawFurniture();
    this.fit();

    stage.eventMode = 'static';
    stage.hitArea = this.app.screen;
    stage.on('pointerdown', (e) => {
      this.drag = { x: e.global.x, y: e.global.y, wx: this.world.x, wy: this.world.y };
    });
    stage.on('pointermove', (e) => {
      if (!this.drag) return;
      this.followId = null;
      this.world.position.set(
        this.drag.wx + e.global.x - this.drag.x,
        this.drag.wy + e.global.y - this.drag.y,
      );
    });
    const end = () => {
      this.drag = null;
    };
    stage.on('pointerup', end);
    stage.on('pointerupoutside', end);
    this.app.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.app.renderer.on('resize', () => {
      stage.hitArea = this.app.screen;
    });
    this.app.ticker.add((t) => {
      this.tick(t.deltaMS / 1000);
    });
  }

  private zoomAt(sx: number, sy: number, k: number): void {
    const s = Math.max(0.4, Math.min(4, this.world.scale.x * k));
    const wx = (sx - this.world.x) / this.world.scale.x;
    const wy = (sy - this.world.y) / this.world.scale.y;
    this.world.scale.set(s);
    this.world.position.set(sx - wx * s, sy - wy * s);
  }

  private drawFloor(): void {
    const g = new Graphics();
    const zoneAt = (x: number, y: number) =>
      Object.values(ZONES).find(
        (z) => x >= z.rect.x && x < z.rect.x + z.rect.w && y >= z.rect.y && y < z.rect.y + z.rect.h,
      );
    for (let y = 0; y < FLOOR.h; y++) {
      for (let x = 0; x < FLOOR.w; x++) {
        const z = zoneAt(x, y);
        tile(g, x, y, z ? z.floor : 0xdcd7cc, (x + y) % 2 === 0 ? 1 : 0.88);
      }
    }
    // Back walls.
    const wallH = 2.2 * TILE.h;
    const o = iso({ x: 0, y: 0 });
    const r = iso({ x: FLOOR.w, y: 0 });
    const l = iso({ x: 0, y: FLOOR.h });
    g.poly([o.x, o.y, r.x, r.y, r.x, r.y - wallH, o.x, o.y - wallH])
      .fill(0xf1ebe0)
      .stroke({ width: 2, color: 0x8a7f6c });
    g.poly([o.x, o.y, l.x, l.y, l.x, l.y - wallH, o.x, o.y - wallH])
      .fill(0xddd4c4)
      .stroke({ width: 2, color: 0x8a7f6c });
    // Room outlines and labels.
    for (const z of Object.values(ZONES)) {
      const { x, y, w, h } = z.rect;
      const pts = [
        iso({ x, y }),
        iso({ x: x + w, y }),
        iso({ x: x + w, y: y + h }),
        iso({ x, y: y + h }),
      ];
      g.poly(pts.flatMap((p) => [p.x, p.y])).stroke({ width: 1.5, color: 0x8a7f6c, alpha: 0.6 });
      const label = text(z.label, 9, 0x5c5345, 'bold');
      const at = iso({ x: x + 0.3, y: y + h - 0.3 });
      label.position.set(at.x - 4, at.y - 6);
      label.alpha = 0.85;
      this.floor.addChild(label);
    }
    this.floor.addChildAt(g, 0);
    // Door.
    const d = new Graphics();
    const d0 = iso({ x: DOOR.x - 0.6, y: FLOOR.h });
    const d1 = iso({ x: DOOR.x + 0.6, y: FLOOR.h });
    d.poly([d0.x, d0.y, d1.x, d1.y, d1.x, d1.y + 6, d0.x, d0.y + 6]).fill(0x6d4c41);
    this.floor.addChild(d);
  }

  private prop(p: Point, w: number, d: number, h: number, color: number, z = 0): Graphics {
    const g = new Graphics();
    isoBox(g, p, w, d, h, color);
    g.eventMode = 'none';
    const s = iso(p);
    g.zIndex = s.y + z;
    this.actors.addChild(g);
    return g;
  }

  private drawFurniture(): void {
    // Desks for each core role, slightly behind where the agent stands.
    for (const role of Object.keys(ROLE_ZONE) as (keyof typeof ROLE_ZONE)[]) {
      const p = deskOf(role);
      this.prop({ x: p.x + 0.55, y: p.y + 0.55 }, 1.3, 0.7, 0.6, 0xa47148);
    }
    // Room props (placeholder blocks).
    this.prop({ x: 1.2, y: 1 }, 1.6, 0.2, 2.2, 0xf8f9fa); // whiteboard
    this.prop({ x: 7.3, y: 1.3 }, 1.6, 1, 0.6, 0x4dabf7); // blueprint table
    this.prop({ x: 19.5, y: 1.3 }, 2.2, 0.6, 0.8, 0xced4da); // test bench
    for (let i = 0; i < 3; i++) this.prop({ x: 18 + i * 1.3, y: 10.8 }, 0.8, 0.8, 2.4, 0x343a40); // server racks
    this.prop({ x: 1.5, y: 6.2 }, 1.8, 0.7, 0.5, 0x9c6644); // sofa
    this.prop({ x: 4, y: 6 }, 0.6, 0.6, 1.2, 0x495057); // coffee machine
    this.prop({ x: 2.5, y: 11 }, 2.2, 0.8, 0.8, 0x8d6e63); // reception desk
    this.prop({ x: OWNER_DESK.x, y: OWNER_DESK.y - 0.6 }, 2, 0.9, 0.75, 0x6f4e37); // your desk

    const owner = new Container();
    const hit = iso(OWNER_DESK);
    owner.hitArea = new Rectangle(hit.x - 40, hit.y - 40, 80, 50);
    owner.eventMode = 'static';
    owner.cursor = 'pointer';
    owner.on('pointertap', () => this.opts.onSelect?.({ kind: 'owner' }));
    owner.zIndex = 1e6;
    this.actors.addChild(owner);

    // CI lamp on the QA bench, server LEDs.
    const lamp = iso({ x: 20.5, y: 1 });
    this.ciLamp.position.set(lamp.x, lamp.y - 40);
    this.ciLamp.zIndex = 1e5;
    this.actors.addChild(this.ciLamp, this.leds);
    this.leds.zIndex = 1e5;

    // Wall clock + usage TV on the back wall, wall of fame on the left wall.
    // Graphics can't hold children in v8, so each sign is a Container: board + text.
    const sign = (at: Point, board: Graphics, label: Text) => {
      const c = new Container();
      c.position.set(at.x, at.y);
      c.addChild(board, label);
      this.floor.addChild(c);
    };
    const clockAt = iso({ x: 7, y: 0 });
    this.clockText.anchor.set(0.5);
    sign(
      { x: clockAt.x, y: clockAt.y - 40 },
      new Graphics().roundRect(-34, -14, 68, 28, 4).fill(0x212529),
      this.clockText,
    );
    const tvAt = iso({ x: 13, y: 0 });
    this.tvText.anchor.set(0.5);
    sign(
      { x: tvAt.x, y: tvAt.y - 40 },
      new Graphics()
        .roundRect(-56, -20, 112, 40, 3)
        .fill(0x0b1d13)
        .stroke({ width: 3, color: 0x343a40 }),
      this.tvText,
    );
    const fameAt = iso({ x: 0, y: 7 });
    this.fameText.position.set(-46, -30);
    sign(
      { x: fameAt.x, y: fameAt.y - 36 },
      new Graphics().roundRect(-52, -34, 104, 66, 3).fill({ color: 0xfff3bf, alpha: 0.95 }),
      this.fameText,
    );
  }

  // ---------- agents ----------

  private agentTarget(a: OfficeAgent, breakIndex: number, tempIndex: number): Point {
    if (a.location === 'leaving') return DOOR;
    if (a.location === 'break') return breakSpot(breakIndex);
    return deskOf(a.role, tempIndex);
  }

  private syncAgents(state: OfficeState): void {
    for (const [id, s] of this.agents) {
      if (!(id in state.agents)) {
        s.root.destroy({ children: true });
        s.monitor.destroy({ children: true });
        this.agents.delete(id);
      }
    }
    for (const a of Object.values(state.agents)) {
      if (this.agents.has(a.id)) continue;
      const start = a.temp ? DOOR : deskOf(a.role);
      this.agents.set(a.id, this.makeAgent(a, { ...start }));
    }
  }

  private makeAgent(a: OfficeAgent, pos: Point): AgentSprite {
    const root = new Container();
    const shadow = new Graphics().ellipse(0, 0, 11, 5).fill({ color: 0x000000, alpha: 0.18 });
    const ring = new Graphics().ellipse(0, 0, 15, 7).stroke({ width: 2, color: 0x339af0 });
    const body = new Graphics();
    body.roundRect(-8, -30, 16, 24, 5).fill(ROLE_COLOR[a.role]);
    body.rect(-7, -8, 5, 8).fill(0x343a40);
    body.rect(2, -8, 5, 8).fill(0x343a40);
    body.circle(0, -38, 8).fill(0xf1c27d);
    body.rect(-8, -46, 16, 5).fill(0x5c3d2e);
    const light = new Graphics().circle(0, -54, 3.5).fill(0xffffff);
    const name = text(ROLE_LABEL[a.role] + (a.temp ? ' (temp)' : ''), 9, 0x212529, 'bold');
    name.anchor.set(0.5, 1);
    name.position.set(0, -56);
    name.style.stroke = { color: 0xffffff, width: 3 };
    const bubbleBg = new Graphics();
    const bubbleText = text('', 8, 0x212529);
    bubbleText.anchor.set(0.5, 1);
    const bubble = new Container();
    bubble.addChild(bubbleBg, bubbleText);
    bubble.position.set(0, -70);
    bubble.visible = false;
    root.addChild(shadow, ring, body, light, name, bubble);
    root.eventMode = 'static';
    root.cursor = 'pointer';
    root.hitArea = new Rectangle(-16, -68, 32, 72);
    root.on('pointertap', (e) => {
      e.stopPropagation();
      this.opts.onSelect?.({ kind: 'agent', id: a.id });
    });
    this.actors.addChild(root);

    const monitor = new Container();
    const monitorScreen = new Graphics();
    const monitorText = text('', 4, 0x8ce99a);
    monitorText.position.set(-17, -21);
    monitor.addChild(monitorScreen, monitorText);
    // On the desk in front of the agent, to one side so the face stays visible.
    const seat = iso(deskOf(a.role));
    monitor.position.set(seat.x + 20, seat.y - 2);
    monitor.scale.set(0.75);
    monitor.zIndex = iso({ x: deskOf(a.role).x + 0.55, y: deskOf(a.role).y + 0.55 }).y + 1;
    monitor.visible = !a.temp;
    monitor.eventMode = 'none';
    this.actors.addChild(monitor);

    return {
      root,
      body,
      light,
      ring,
      bubble,
      bubbleBg,
      bubbleText,
      monitor,
      monitorScreen,
      monitorText,
      pos,
      phase: Math.random() * 6,
    };
  }

  private syncFolders(state: OfficeState): void {
    for (const [id, f] of this.folders) {
      if (!(id in state.folders)) {
        f.root.destroy({ children: true });
        this.folders.delete(id);
      }
    }
    for (const f of Object.values(state.folders)) {
      let s = this.folders.get(f.runId);
      if (!s || s.color !== f.color || s.paused !== f.paused) {
        s?.root.destroy({ children: true });
        s = this.makeFolder(f, s?.pos ?? folderSlot('reception', 0));
        this.folders.set(f.runId, s);
      }
    }
  }

  private makeFolder(f: OfficeFolder, pos: Point): FolderSprite {
    const root = new Container();
    const glow = new Graphics().ellipse(0, -4, 22, 11).fill({ color: 0xffd43b, alpha: 0.7 });
    const card = new Graphics();
    const c = f.paused ? 0xadb5bd : parseColor(f.color);
    card
      .poly([-10, -6, 2, -12, 12, -7, 0, -1])
      .fill(c)
      .stroke({ width: 1, color: 0x212529, alpha: 0.5 });
    card.poly([-10, -6, 0, -1, 0, 2, -10, -3]).fill({ color: 0x000000, alpha: 0.2 });
    if (f.paused) card.rect(-2, -9, 1.5, 4).fill(0x212529).rect(1, -9, 1.5, 4).fill(0x212529);
    root.addChild(glow, card);
    root.eventMode = 'static';
    root.cursor = 'pointer';
    root.hitArea = new Rectangle(-14, -16, 28, 20);
    root.on('pointertap', (e) => {
      e.stopPropagation();
      this.opts.onSelect?.({ kind: 'folder', runId: f.runId });
    });
    this.actors.addChild(root);
    return { root, card, glow, pos: { ...pos }, color: f.color, paused: f.paused };
  }

  // ---------- animation ----------

  private tick(dt: number): void {
    this.time += dt;
    const state = this.state;
    if (!state) return;
    const now = Date.now();
    const motion = !this.opts.reducedMotion;

    // Agents walk to their spots and animate by status.
    const onBreak = Object.values(state.agents).filter((a) => a.location === 'break');
    const temps: Record<string, number> = {};
    for (const a of Object.values(state.agents)) {
      const s = this.agents.get(a.id);
      if (!s) continue;
      const tempIndex = a.temp ? (temps[a.role] = (temps[a.role] ?? 0) + 1) : 0;
      const target = this.agentTarget(a, onBreak.indexOf(a), tempIndex);
      const dx = target.x - s.pos.x;
      const dy = target.y - s.pos.y;
      const dist = Math.hypot(dx, dy);
      const step = WALK_SPEED * dt;
      const walking = dist > 0.02;
      if (walking) {
        const k = Math.min(1, step / dist);
        s.pos.x += dx * k;
        s.pos.y += dy * k;
      } else if (a.location === 'leaving') {
        this.opts.onAgentGone?.(a.id);
      }
      const p = iso(s.pos);
      const t = this.time + s.phase;
      let bob = 0;
      let sway = 0;
      if (motion) {
        if (walking) bob = Math.abs(Math.sin(t * 12)) * -3;
        else if (a.status === 'working') bob = Math.sin(t * 18) * 0.8;
        else if (a.status === 'thinking') sway = Math.sin(t * 2) * 0.06;
        else if (a.status === 'stuck') sway = Math.sin(t * 25) * 0.05;
        else bob = Math.sin(t * 2) * 0.6;
      }
      s.root.position.set(p.x, p.y + bob);
      s.body.rotation = sway;
      s.root.zIndex = p.y + 0.5;
      s.light.clear().circle(0, -54, 3.5).fill(STATUS_COLOR[a.status]);
      if (a.status === 'stuck') s.body.tint = 0xffc9c9;
      else s.body.tint = 0xffffff;
      s.ring.visible = this.selected?.kind === 'agent' && this.selected.id === a.id;

      const bubble = walking ? null : visibleBubble(a, now);
      const label =
        bubble ??
        (a.status === 'on_break'
          ? '☕ On break'
          : a.status === 'stuck'
            ? 'Stuck!'
            : a.status === 'waiting'
              ? 'Waiting for you'
              : null);
      if (label) {
        const clipped = label.length > 34 ? `${label.slice(0, 33)}…` : label;
        if (s.bubbleText.text !== clipped) {
          s.bubbleText.text = clipped;
          const w = s.bubbleText.width + 10;
          s.bubbleBg
            .clear()
            .roundRect(-w / 2, -s.bubbleText.height - 6, w, s.bubbleText.height + 6, 5)
            .fill(0xffffff)
            .stroke({ width: 1, color: 0x868e96 });
          s.bubbleBg.poly([-3, 0, 3, 0, 0, 5]).fill(0xffffff);
        }
        s.bubbleText.position.set(0, -3);
        s.bubble.visible = true;
      } else {
        s.bubble.visible = false;
      }

      // Desk monitor: lit while the agent works, with its last activity lines.
      const lit = a.location === 'desk' && (a.status === 'working' || a.status === 'thinking');
      s.monitorScreen
        .clear()
        .rect(-19, -24, 38, 24)
        .fill(lit ? 0x0b1d13 : 0x343a40)
        .stroke({ width: 2, color: 0x212529 });
      const lines = lit ? a.monitor.join('\n') : '';
      if (s.monitorText.text !== lines) s.monitorText.text = lines;
    }
    if (this.followId) {
      const s = this.agents.get(this.followId);
      if (s) {
        const p = iso(s.pos);
        const k = this.world.scale.x;
        const tx = this.app.screen.width / 2 - p.x * k;
        const ty = this.app.screen.height / 2 - p.y * k;
        this.world.position.set(
          this.world.x + (tx - this.world.x) * 0.1,
          this.world.y + (ty - this.world.y) * 0.1,
        );
      }
    }

    // Folders glide to their slot in the current room; gate folders glow on your desk.
    const perZone: Partial<Record<ZoneId, number>> = {};
    let gateIndex = 0;
    for (const f of Object.values(state.folders).sort((a, b) => (a.runId < b.runId ? -1 : 1))) {
      const s = this.folders.get(f.runId);
      if (!s) continue;
      let target: Point;
      if (f.atGate) {
        target = { x: OWNER_DESK.x - 0.6 + gateIndex * 0.5, y: OWNER_DESK.y - 0.9 };
        gateIndex++;
      } else {
        const i = (perZone[f.zone] = (perZone[f.zone] ?? -1) + 1);
        target = folderSlot(f.zone, i);
      }
      s.pos.x += (target.x - s.pos.x) * Math.min(1, dt * 2.5);
      s.pos.y += (target.y - s.pos.y) * Math.min(1, dt * 2.5);
      const p = iso(s.pos);
      s.root.position.set(p.x, p.y - (f.atGate ? 24 : 0));
      s.root.zIndex = p.y + 40;
      s.glow.visible = f.atGate;
      s.glow.alpha = motion ? 0.45 + Math.sin(this.time * 4) * 0.3 : 0.6;
      const sel = this.selected?.kind === 'folder' && this.selected.runId === f.runId;
      s.root.scale.set(sel ? 2 : 1.5);
    }

    // Lamps, clock, TV.
    this.ciLamp.clear();
    if (state.ciLamp) {
      this.ciLamp.circle(0, 0, 6).fill(state.ciLamp === 'green' ? 0x40c057 : 0xfa5252);
      this.ciLamp
        .circle(0, 0, 10)
        .fill({ color: state.ciLamp === 'green' ? 0x40c057 : 0xfa5252, alpha: 0.25 });
    } else {
      this.ciLamp.circle(0, 0, 6).fill(0x868e96);
    }
    this.leds.clear();
    for (let i = 0; i < 3; i++) {
      const base = iso({ x: 18 + i * 1.3, y: 10.8 });
      for (let j = 0; j < 4; j++) {
        const on = !motion || Math.sin(this.time * (3 + j) + i * 2) > 0;
        this.leds
          .rect(base.x - 6 + j * 4, base.y - 56 + j * 9, 2, 2)
          .fill(on ? 0x69db7c : 0x2b8a3e);
      }
    }
    const d = new Date(now);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const cd = state.usage.limitHit ? countdown(state.usage.resetsAt, now) : null;
    const clock = cd ? `${hhmm}\n⏳ ${cd}` : hhmm;
    if (this.clockText.text !== clock) this.clockText.text = clock;
    const tv = state.usage.limitHit
      ? `ON BREAK\nresumes in ${cd ?? '?'}`
      : `${state.usage.usedPercent !== null ? `usage ${String(Math.round(state.usage.usedPercent))}%\n` : ''}active ${String(state.usage.activeRuns)}/${String(state.usage.concurrency)} · queue ${String(state.usage.queueLength)}`;
    if (this.tvText.text !== tv) this.tvText.text = tv;

    // Confetti.
    for (const c of this.confetti) {
      c.g.x += c.vx * dt;
      c.g.y += c.vy * dt;
      c.vy += 160 * dt;
      c.life -= dt;
      c.g.alpha = Math.max(0, c.life);
    }
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const c = this.confetti[i];
      if (c && c.life <= 0) {
        c.g.destroy();
        this.confetti.splice(i, 1);
      }
    }

    // Day/night lighting.
    const dark = (1 - daylight(d)) * 0.16;
    this.night
      .clear()
      .rect(0, 0, this.app.screen.width, this.app.screen.height)
      .fill({ color: 0x0b1030, alpha: dark });
  }

  private burst(r: { x: number; y: number; w: number; h: number }): void {
    if (this.opts.reducedMotion) return;
    const c = iso({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    const colors = [0xff6b6b, 0xffd43b, 0x69db7c, 0x4dabf7, 0xda77f2];
    for (let i = 0; i < 60; i++) {
      const g = new Graphics().rect(-2, -2, 4, 4).fill(colors[i % colors.length] ?? 0xffffff);
      g.position.set(c.x, c.y - 40);
      this.overlay.addChild(g);
      this.confetti.push({
        g,
        vx: (Math.random() - 0.5) * 220,
        vy: -Math.random() * 220 - 60,
        life: 1.6 + Math.random(),
      });
    }
  }
}
