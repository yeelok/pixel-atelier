// Pixi's event system is a side-effect import; bundlers may drop it without this line.
import 'pixi.js/events';
import {
  Application,
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Texture,
  TextureStyle,
} from 'pixi.js';

import {
  DOOR,
  FLOOR,
  OWNER_DESK,
  ROLE_COLOR,
  ROLE_LABEL,
  TILE,
  WALL_TILES,
  ZONES,
  breakSpot,
  deskOf,
  folderSlot,
  type Point,
  type ZoneId,
} from './layout.js';
import {
  CLEAR,
  RACK_LEDS,
  blueprint,
  bookshelf,
  bubble,
  chair,
  clockFace,
  coffeeMachine,
  corkBoard,
  desk,
  drawText,
  floorBitmap,
  folder,
  fridge,
  icon,
  lookFor,
  monitorBack,
  nameTag,
  person,
  plant,
  rug,
  serverRack,
  sofa,
  testBench,
  textBitmap,
  tvFrame,
  wallBitmap,
  waterCooler,
  whiteboard,
  type Bitmap,
  type Look,
  type Pose,
} from './sprites.js';
import {
  countdown,
  daylight,
  toolGlow,
  visibleBubble,
  type OfficeAgent,
  type OfficeFolder,
  type OfficeState,
} from './state.js';

/**
 * PixiJS renderer for the office (FR-021): a top-down pixel-art floor seen from slightly above,
 * with the window wall at the top. It only draws an OfficeState; all logic lives in the pure
 * state module, and all art in `sprites.ts`. The world is built in art pixels and scaled up
 * with nearest-neighbour sampling, so every sprite stays crisp.
 */
export type OfficeSelection =
  { kind: 'agent'; id: string } | { kind: 'folder'; runId: string } | { kind: 'owner' };

export type RendererOptions = {
  onSelect?: (s: OfficeSelection) => void;
  /** A leaving temp hire reached the door. */
  onAgentGone?: (id: string) => void;
  reducedMotion?: boolean;
};

const WALK_SPEED = 2.6; // tiles per second
/** Feet sit this far below a seat point, so the desk hides the legs. */
const FEET = 6;
const WORLD = { w: FLOOR.w * TILE, top: -WALL_TILES * TILE, h: (FLOOR.h + WALL_TILES) * TILE };
const STATUS_DOT: Record<OfficeAgent['status'], number> = {
  working: 0x51cf66,
  thinking: 0xfcc419,
  waiting: 0x339af0,
  stuck: 0xff6b6b,
  idle: 0x868e96,
  on_break: 0xffa94d,
};

/** Hung on the window wall, in world pixels: what, where, and the plain-wall span behind it. */
const WALL = {
  whiteboard: { x: 14, y: -48, solid: [10, 48] as [number, number] },
  clock: { x: 121, y: -58, solid: [118, 139] as [number, number] },
  blueprint: { x: 146, y: -50, solid: [143, 175] as [number, number] },
  tv: { x: 198, y: -52, w: 40, h: 24, solid: [194, 242] as [number, number] },
  fame: { x: 288, y: -54, w: 48, h: 30, solid: [284, 340] as [number, number] },
};

function toTexture(b: Bitmap): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = b.w;
  canvas.height = b.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  const img = ctx.createImageData(b.w, b.h);
  b.px.forEach((c, i) => {
    if (c === CLEAR) return;
    img.data[i * 4] = (c >> 16) & 0xff;
    img.data[i * 4 + 1] = (c >> 8) & 0xff;
    img.data[i * 4 + 2] = c & 0xff;
    img.data[i * 4 + 3] = 255;
  });
  ctx.putImageData(img, 0, 0);
  const t = Texture.from(canvas);
  t.source.scaleMode = 'nearest';
  return t;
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

const px = (p: Point): Point => ({ x: p.x * TILE, y: p.y * TILE });

/** A sprite whose texture is rebuilt only when its key changes (old textures are freed). */
class Dynamic {
  readonly sprite = new Sprite();
  private key: string | null = null;
  constructor(anchorX = 0.5, anchorY = 1) {
    this.sprite.anchor.set(anchorX, anchorY);
    this.sprite.eventMode = 'none';
  }
  set(key: string | null, make: () => Bitmap): void {
    if (key === this.key) return;
    const old = this.sprite.texture;
    this.key = key;
    this.sprite.texture = key === null ? Texture.EMPTY : toTexture(make());
    if (old !== Texture.EMPTY) old.destroy(true);
    this.sprite.visible = key !== null;
  }
  destroy(): void {
    this.set(null, () => ({ w: 0, h: 0, px: [] }));
    this.sprite.destroy();
  }
}

type AgentView = {
  root: Container;
  body: Sprite;
  ring: Graphics;
  desk: Sprite;
  monitor: Sprite;
  chair: Sprite;
  glow: Graphics;
  tag: Dynamic;
  bubble: Dynamic;
  icon: Dynamic;
  look: Look;
  seat: Point;
  pos: Point;
  facing: 'front' | 'back';
  phase: number;
};

type FolderView = {
  sprite: Sprite;
  glow: Graphics;
  pos: Point;
  color: string;
  paused: boolean;
};

export class OfficeRenderer {
  private state: OfficeState | null = null;
  private readonly world = new Container();
  private readonly backdrop = new Container();
  private readonly actors = new Container();
  private readonly night = new Graphics();
  private readonly glows = new Container();
  private readonly ui = new Container();
  private readonly overlay = new Container();
  private readonly agents = new Map<string, AgentView>();
  private readonly folders = new Map<string, FolderView>();
  private readonly textures = new Map<string, Texture>();
  private readonly wall = new Dynamic(0, 0);
  private readonly clock = new Dynamic(0, 0);
  private readonly tvText = new Dynamic(0.5, 0.5);
  private readonly fame = new Dynamic(0, 0);
  private readonly leds = new Graphics();
  private readonly ciLamp = new Graphics();
  private readonly racks: Point[] = [];
  private readonly confetti: { g: Graphics; vx: number; vy: number; life: number }[] = [];
  private readonly seenCelebrations = new Set<string>();
  private selected: OfficeSelection | null = null;
  private followId: string | null = null;
  private time = 0;
  private fitScale = 1;
  private drag: { x: number; y: number; wx: number; wy: number } | null = null;
  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = this.app.canvas.getBoundingClientRect();
    this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
  };

  private constructor(
    private readonly app: Application,
    private readonly opts: RendererOptions,
  ) {}

  static async create(el: HTMLElement, opts: RendererOptions = {}): Promise<OfficeRenderer> {
    TextureStyle.defaultOptions.scaleMode = 'nearest';
    const app = new Application();
    await app.init({
      resizeTo: el,
      backgroundAlpha: 0,
      antialias: false,
      roundPixels: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    app.canvas.setAttribute('aria-hidden', 'true');
    app.canvas.style.imageRendering = 'pixelated';
    el.appendChild(app.canvas);
    const r = new OfficeRenderer(app, opts);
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
    const shipped = state.shipped.slice(-3).map((s) => s.title.slice(0, 10).toUpperCase());
    this.fame.set(`fame:${shipped.join('|')}:${String(state.shipped.length)}`, () => {
      const b = corkBoard(WALL.fame.w, WALL.fame.h);
      drawText(b, `SHIPPED ${String(state.shipped.length)}`, 3, 3, 0x2b2230);
      shipped.forEach((t, i) => {
        drawText(b, `*${t}`, 3, 10 + i * 6, 0x7a1f1f);
      });
      return b;
    });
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
    const c = px({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    const s = Math.max(this.fitScale * 2, 3);
    this.world.scale.set(s);
    this.world.position.set(
      this.app.screen.width / 2 - c.x * s,
      this.app.screen.height / 2 - c.y * s,
    );
  }

  fit(): void {
    const s = Math.min(this.app.screen.width / WORLD.w, this.app.screen.height / WORLD.h) * 0.98;
    // Whole-number scales keep pixels square; only drop below 2× on small screens.
    const scale = s >= 2 ? Math.floor(s * 2) / 2 : s;
    this.fitScale = scale;
    this.world.scale.set(scale);
    this.world.position.set(
      Math.round((this.app.screen.width - WORLD.w * scale) / 2),
      Math.round((this.app.screen.height - WORLD.h * scale) / 2 - WORLD.top * scale),
    );
  }

  destroy(): void {
    this.app.canvas.removeEventListener('wheel', this.onWheel);
    this.app.destroy({ removeView: true }, { children: true, texture: true });
    for (const t of this.textures.values()) t.destroy(true);
    this.textures.clear();
  }

  // ---------- setup ----------

  private tex(key: string, make: () => Bitmap): Texture {
    let t = this.textures.get(key);
    if (!t) {
      t = toTexture(make());
      this.textures.set(key, t);
    }
    return t;
  }

  /** A static sprite with its bottom centre at `at` (tile coords). */
  private place(key: string, make: () => Bitmap, at: Point, layer = this.actors): Sprite {
    const s = new Sprite(this.tex(key, make));
    s.anchor.set(0.5, 1);
    const p = px(at);
    s.position.set(Math.round(p.x), Math.round(p.y));
    s.zIndex = p.y;
    s.eventMode = 'none';
    layer.addChild(s);
    return s;
  }

  private build(): void {
    const stage = this.app.stage;
    stage.addChild(this.world);
    this.world.addChild(this.backdrop, this.actors, this.night, this.glows, this.ui, this.overlay);
    this.actors.sortableChildren = true;
    this.glows.blendMode = 'add';
    // The stage is interactive, and Pixi passes that mode down: decorative layers must opt out,
    // or they swallow clicks meant for agents and folders.
    for (const c of [this.backdrop, this.night, this.glows, this.ui, this.overlay]) {
      c.eventMode = 'none';
    }
    this.drawRoom();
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
    const s = Math.max(this.fitScale * 0.6, Math.min(10, this.world.scale.x * k));
    const wx = (sx - this.world.x) / this.world.scale.x;
    const wy = (sy - this.world.y) / this.world.scale.y;
    this.world.scale.set(s);
    this.world.position.set(sx - wx * s, sy - wy * s);
  }

  private drawRoom(): void {
    const floor = new Sprite(this.tex('floor', floorBitmap));
    this.backdrop.addChild(floor);
    this.wall.sprite.position.set(0, WORLD.top);
    this.backdrop.addChild(this.wall.sprite);
    // Rugs in your office and the hall lounge.
    for (const [key, w, h, color, at] of [
      ['rug', 72, 40, 0x9c3d3d, { x: OWNER_DESK.x * TILE, y: OWNER_DESK.y * TILE + 4 }],
      ['hallRug', 88, 44, 0x3f6b73, { x: 11 * TILE, y: 8.2 * TILE }],
    ] as const) {
      const r = new Sprite(this.tex(key, () => rug(w, h, color)));
      r.anchor.set(0.5);
      r.position.set(at.x, at.y);
      this.backdrop.addChild(r);
    }
    // Wall hangings.
    const hang = (key: string, make: () => Bitmap, x: number, y: number) => {
      const s = new Sprite(this.tex(key, make));
      s.position.set(x, y);
      this.backdrop.addChild(s);
    };
    hang('whiteboard', () => whiteboard(), WALL.whiteboard.x, WALL.whiteboard.y);
    hang('blueprint', blueprint, WALL.blueprint.x, WALL.blueprint.y);
    hang('tv', () => tvFrame(WALL.tv.w, WALL.tv.h, 0x0b1d13), WALL.tv.x, WALL.tv.y);
    this.clock.sprite.position.set(WALL.clock.x + 2, WALL.clock.y + 2);
    this.tvText.sprite.position.set(WALL.tv.x + WALL.tv.w / 2, WALL.tv.y + WALL.tv.h / 2);
    this.fame.sprite.position.set(WALL.fame.x, WALL.fame.y);
    this.backdrop.addChild(this.clock.sprite, this.tvText.sprite, this.fame.sprite);
  }

  private drawFurniture(): void {
    // Room by room (tile coords, bottom centre).
    this.place('plant', plant, { x: 0.7, y: 1.4 });
    this.place('shelf1', () => bookshelf(1), { x: 5.3, y: 1.7 });
    this.place('plant', plant, { x: 10.4, y: 1.3 });
    this.place('cooler', waterCooler, { x: 11.6, y: 1.6 });
    this.place('plant', plant, { x: 16.4, y: 1.3 });
    const bench = { x: 20, y: 5.7 };
    this.place('bench', testBench, bench);
    this.place('plant', plant, { x: 21.4, y: 1.3 });
    this.place('fridge', fridge, { x: 0.6, y: 7.3 });
    this.place('coffee', coffeeMachine, { x: 4.3, y: 6.5 });
    this.place('sofa', () => sofa(40), { x: 2.5, y: 9.7 });
    this.place('plant', plant, { x: 4.5, y: 9.75 });
    this.place('shelf3', () => bookshelf(3), { x: 21.3, y: 7.7 });
    this.place('plant', plant, { x: 17.6, y: 7.5 });
    this.place('reception', () => desk(44, 14, 0xa0704a), { x: 2.6, y: 12.3 });
    this.place('plant', plant, { x: 0.6, y: 13.7 });
    this.place('plant', plant, { x: 5.4, y: 13.7 });
    this.place('shelf2', () => bookshelf(2), { x: 12.4, y: 11.6 });
    this.place('plant', plant, { x: 7.6, y: 11.4 });
    // A lounge in the hall: meeting table, chairs, plants.
    this.place('plant', plant, { x: 6.5, y: 6.9 });
    this.place('plant', plant, { x: 16.4, y: 9.7 });
    for (const x of [9.6, 11, 12.4]) this.place('chair', chair, { x, y: 7.9 });
    this.place('meeting', () => desk(52, 12, 0xc8a27a), { x: 11, y: 8.9 });
    for (const at of [
      { x: 21.45, y: 11.85 },
      { x: 21.45, y: 13.75 },
    ]) {
      this.place('rack', serverRack, at);
      this.racks.push(px(at));
    }
    this.glows.addChild(this.leds, this.ciLamp);
    this.ciLamp.position.set(bench.x * TILE + 9, bench.y * TILE - 12);

    // Your desk, where gate folders land; the chair is yours.
    const o = px(OWNER_DESK);
    const ownerChair = this.place('chair', chair, { x: OWNER_DESK.x, y: OWNER_DESK.y - 0.1 });
    ownerChair.zIndex = o.y - 10;
    const d = new Sprite(this.tex('ownerDesk', () => desk(40, 16, 0x6f4a33)));
    d.anchor.set(0.5, 0);
    d.position.set(o.x, o.y - 4);
    d.zIndex = o.y + 12;
    d.eventMode = 'none';
    this.actors.addChild(d);
    const owner = new Container();
    owner.hitArea = new Rectangle(o.x - 22, o.y - 18, 44, 34);
    owner.eventMode = 'static';
    owner.cursor = 'pointer';
    owner.on('pointertap', () => this.opts.onSelect?.({ kind: 'owner' }));
    owner.zIndex = -1;
    this.actors.addChild(owner);
  }

  // ---------- agents ----------

  private agentTarget(a: OfficeAgent, view: AgentView, breakIndex: number): Point {
    if (a.location === 'leaving') return DOOR;
    if (a.location === 'break') return breakSpot(breakIndex);
    return view.seat;
  }

  private syncAgents(state: OfficeState): void {
    for (const [id, v] of this.agents) {
      if (!(id in state.agents)) {
        for (const s of [v.root, v.desk, v.monitor, v.chair, v.glow]) s.destroy({ children: true });
        v.tag.destroy();
        v.bubble.destroy();
        v.icon.destroy();
        this.agents.delete(id);
      }
    }
    for (const a of Object.values(state.agents)) {
      if (this.agents.has(a.id)) continue;
      const temps = [...this.agents.values()].filter(
        (v) => v.root.label === `temp:${a.role}`,
      ).length;
      const seat = a.temp ? deskOf(a.role, temps + 1) : deskOf(a.role);
      // Temp hires come in through the entrance, side by side rather than stacked.
      const start = a.temp ? { x: DOOR.x - 0.6 + (temps % 3) * 0.6, y: DOOR.y + 0.3 } : seat;
      this.agents.set(a.id, this.makeAgent(a, seat, { ...start }));
    }
  }

  private makeAgent(a: OfficeAgent, seat: Point, pos: Point): AgentView {
    const s = px(seat);
    const chairSprite = new Sprite(this.tex('chair', chair));
    chairSprite.anchor.set(0.5, 1);
    chairSprite.position.set(Math.round(s.x), Math.round(s.y + 3));
    chairSprite.zIndex = s.y + FEET - 1;
    const deskSprite = new Sprite(this.tex('desk', () => desk()));
    deskSprite.anchor.set(0.5, 0);
    deskSprite.position.set(Math.round(s.x), Math.round(s.y + 2));
    deskSprite.zIndex = s.y + FEET + 0.5;
    const monitor = new Sprite(this.tex('monitor', monitorBack));
    monitor.anchor.set(0.5, 1);
    monitor.position.set(Math.round(s.x + 6), Math.round(s.y + 5));
    monitor.zIndex = s.y + FEET + 0.6;
    for (const sp of [chairSprite, deskSprite, monitor]) sp.eventMode = 'none';

    const root = new Container();
    root.label = a.temp ? `temp:${a.role}` : `core:${a.role}`;
    const shadow = new Graphics().ellipse(0, 0, 6, 2).fill({ color: 0x000000, alpha: 0.25 });
    const ring = new Graphics().ellipse(0, 0, 8, 3).stroke({ width: 1, color: 0xffffff });
    const body = new Sprite();
    body.anchor.set(0.5, 1);
    body.position.set(0, 1);
    root.addChild(shadow, ring, body);
    root.eventMode = 'static';
    root.cursor = 'pointer';
    root.hitArea = new Rectangle(-8, -19, 16, 21);
    root.on('pointertap', (e) => {
      e.stopPropagation();
      this.opts.onSelect?.({ kind: 'agent', id: a.id });
    });
    const glow = new Graphics();
    this.actors.addChild(chairSprite, deskSprite, monitor, root);
    this.glows.addChild(glow);
    const tag = new Dynamic();
    const bub = new Dynamic();
    const ic = new Dynamic(0, 1);
    this.ui.addChild(tag.sprite, bub.sprite, ic.sprite);
    return {
      root,
      body,
      ring,
      desk: deskSprite,
      monitor,
      chair: chairSprite,
      glow,
      tag,
      bubble: bub,
      icon: ic,
      look: lookFor(a.id, ROLE_COLOR[a.role]),
      seat,
      pos,
      facing: 'front',
      phase: Math.random() * 10,
    };
  }

  private syncFolders(state: OfficeState): void {
    for (const [id, f] of this.folders) {
      if (!(id in state.folders)) {
        f.sprite.destroy();
        f.glow.destroy();
        this.folders.delete(id);
      }
    }
    for (const f of Object.values(state.folders)) {
      let v = this.folders.get(f.runId);
      if (!v || v.color !== f.color || v.paused !== f.paused) {
        v?.sprite.destroy();
        v?.glow.destroy();
        v = this.makeFolder(f, v?.pos ?? folderSlot('reception', 0));
        this.folders.set(f.runId, v);
      }
    }
  }

  private makeFolder(f: OfficeFolder, pos: Point): FolderView {
    const color = parseColor(f.color);
    const sprite = new Sprite(
      this.tex(`folder:${String(color)}:${String(f.paused)}`, () => folder(color, f.paused)),
    );
    sprite.anchor.set(0.5, 1);
    sprite.eventMode = 'static';
    sprite.cursor = 'pointer';
    sprite.hitArea = new Rectangle(-7, -9, 14, 11);
    sprite.on('pointertap', (e) => {
      e.stopPropagation();
      this.opts.onSelect?.({ kind: 'folder', runId: f.runId });
    });
    // A halo under the folder (not over it), so the folder's colour stays readable.
    const glow = new Graphics().ellipse(0, 0, 10, 5).fill({ color: 0xffd43b, alpha: 0.5 });
    glow.blendMode = 'add';
    glow.eventMode = 'none';
    this.actors.addChild(glow, sprite);
    return { sprite, glow, pos: { ...pos }, color: f.color, paused: f.paused };
  }

  private frame(a: OfficeAgent, v: AgentView, walking: boolean, atDesk: boolean): Texture {
    const motion = !this.opts.reducedMotion;
    const t = this.time + v.phase;
    let pose: Pose = 'stand';
    if (walking) pose = motion && Math.floor(t / 0.16) % 2 === 0 ? 'walk1' : 'walk2';
    else if (atDesk && a.status === 'working')
      pose = motion && Math.floor(t / 0.18) % 2 === 0 ? 'type1' : 'type2';
    const facing = walking ? v.facing : 'front';
    const asleep = !walking && atDesk && a.status === 'idle';
    return this.tex(`p:${a.id}:${pose}:${facing}:${String(asleep)}`, () =>
      person(v.look, { pose, facing, eyesClosed: asleep }),
    );
  }

  // ---------- animation ----------

  private tick(dt: number): void {
    this.time += dt;
    const state = this.state;
    if (!state) return;
    const now = Date.now();
    const date = new Date(now);
    const motion = !this.opts.reducedMotion;
    const light = daylight(date);
    const dark = 1 - light;

    // Window wall and clock follow real time (redrawn once a minute).
    const minute = `${String(date.getHours())}:${String(date.getMinutes())}`;
    this.wall.set(`wall:${minute}`, () =>
      wallBitmap(light, [
        WALL.whiteboard.solid,
        WALL.clock.solid,
        WALL.blueprint.solid,
        WALL.tv.solid,
        WALL.fame.solid,
      ]),
    );
    this.clock.set(`clock:${minute}`, () => clockFace(date.getHours(), date.getMinutes()));

    // Agents walk to their spots and animate by status.
    const onBreak = Object.values(state.agents).filter((a) => a.location === 'break');
    for (const a of Object.values(state.agents)) {
      const v = this.agents.get(a.id);
      if (!v) continue;
      const target = this.agentTarget(a, v, onBreak.indexOf(a));
      const dx = target.x - v.pos.x;
      const dy = target.y - v.pos.y;
      const dist = Math.hypot(dx, dy);
      const walking = dist > 0.02;
      if (walking) {
        const k = Math.min(1, (WALK_SPEED * dt) / dist);
        v.pos.x += dx * k;
        v.pos.y += dy * k;
        v.facing = dy < -Math.abs(dx) * 0.5 ? 'back' : 'front';
      } else if (a.location === 'leaving') {
        this.opts.onAgentGone?.(a.id);
      }
      const atDesk = !walking && a.location === 'desk';
      const p = px(v.pos);
      const feet = { x: Math.round(p.x), y: Math.round(p.y + FEET) };
      v.root.position.set(feet.x, feet.y);
      v.root.zIndex = feet.y;
      v.body.texture = this.frame(a, v, walking, atDesk);
      v.ring.visible = this.selected?.kind === 'agent' && this.selected.id === a.id;
      const label = ROLE_LABEL[a.role].toUpperCase() + (a.temp ? ' (TEMP)' : '');
      v.tag.set(`${label}|${a.status}`, () =>
        nameTag(label, ROLE_COLOR[a.role], STATUS_DOT[a.status]),
      );
      v.tag.sprite.position.set(feet.x, feet.y - 19);

      // Speech bubble: the latest tool use, or what the agent is up to.
      const said = walking ? null : visibleBubble(a, now);
      const text =
        said ??
        (a.status === 'thinking' && atDesk ? '...' : a.status === 'stuck' ? 'Stuck!' : null);
      v.bubble.set(text, () => bubble(text ?? ''));
      v.bubble.sprite.position.set(feet.x, feet.y - 29);

      // Floating icon: needs you, stuck, or dozing.
      const iconKey =
        a.status === 'waiting'
          ? '?'
          : a.status === 'stuck'
            ? '!'
            : atDesk && a.status === 'idle'
              ? 'z'
              : null;
      v.icon.set(iconKey, () =>
        iconKey === 'z'
          ? textBitmap('Z', 0xdee2e6)
          : icon(iconKey ?? '?', iconKey === '!' ? 0xe03131 : 0x1c7ed6),
      );
      const float = motion ? Math.sin((this.time + v.phase) * 2) * 1.5 : 0;
      v.icon.sprite.position.set(
        feet.x + 6,
        Math.round(feet.y - 15 + (iconKey === 'z' ? float : 0)),
      );

      // Desk monitor glow: coloured by the tool in use while the agent works.
      const lit = atDesk && (a.status === 'working' || a.status === 'thinking');
      v.glow.clear();
      if (lit) {
        const pulse = motion ? 0.85 + Math.sin((this.time + v.phase) * 3) * 0.15 : 1;
        v.glow
          .ellipse(v.monitor.x, v.monitor.y - 4, 12, 7)
          .fill({ color: toolGlow(a.tool), alpha: (0.3 + dark * 0.35) * pulse });
      }
    }
    if (this.followId) {
      const v = this.agents.get(this.followId);
      if (v) {
        const p = px(v.pos);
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
    const deskTop = OWNER_DESK.y * TILE + 1;
    for (const f of Object.values(state.folders).sort((a, b) => (a.runId < b.runId ? -1 : 1))) {
      const v = this.folders.get(f.runId);
      if (!v) continue;
      let target: Point;
      if (f.atGate) {
        target = { x: OWNER_DESK.x - 0.7 + (gateIndex % 4) * 0.45, y: deskTop / TILE };
        gateIndex++;
      } else {
        const i = (perZone[f.zone] = (perZone[f.zone] ?? -1) + 1);
        target = folderSlot(f.zone, i);
      }
      v.pos.x += (target.x - v.pos.x) * Math.min(1, dt * 2.5);
      v.pos.y += (target.y - v.pos.y) * Math.min(1, dt * 2.5);
      const p = px(v.pos);
      v.sprite.position.set(Math.round(p.x), Math.round(p.y));
      v.sprite.zIndex = f.atGate ? OWNER_DESK.y * TILE + 20 : p.y;
      const sel = this.selected?.kind === 'folder' && this.selected.runId === f.runId;
      v.sprite.scale.set(sel ? 1.5 : 1);
      v.glow.position.set(p.x, p.y - 2);
      v.glow.zIndex = v.sprite.zIndex - 0.1;
      v.glow.visible = f.atGate;
      v.glow.alpha = motion ? 0.6 + Math.sin(this.time * 4) * 0.4 : 0.8;
    }

    // Server LEDs and the QA lamp.
    this.leds.clear();
    for (const [ri, r] of this.racks.entries()) {
      for (const [li, led] of RACK_LEDS.entries()) {
        const on = !motion || Math.sin(this.time * (2 + li) + ri * 3) > -0.2;
        this.leds
          .rect(r.x - 7 + led.x, r.y - 28 + led.y, 1, 1)
          .fill({ color: on ? 0x69db7c : 0x2b8a3e, alpha: on ? 1 : 0.5 });
      }
    }
    const lampColor =
      state.ciLamp === 'green' ? 0x40c057 : state.ciLamp === 'red' ? 0xfa5252 : 0x868e96;
    this.ciLamp
      .clear()
      .circle(0, 0, 2)
      .fill(lampColor)
      .circle(0, 0, 6)
      .fill({ color: lampColor, alpha: state.ciLamp ? 0.35 : 0 });

    // Usage TV.
    const cd = state.usage.limitHit ? countdown(state.usage.resetsAt, now) : null;
    const tv = state.usage.limitHit
      ? `ON BREAK\nBACK ${cd ?? '?'}`
      : `${state.usage.usedPercent !== null ? `USE ${String(Math.round(state.usage.usedPercent))}%` : 'RUNS'}\n${String(state.usage.activeRuns)}/${String(state.usage.concurrency)} Q${String(state.usage.queueLength)}`;
    this.tvText.set(`tv:${tv}`, () => textBitmap(tv, state.usage.limitHit ? 0xffa94d : 0x8ce99a));

    // Confetti.
    for (const c of this.confetti) {
      c.g.x += c.vx * dt;
      c.g.y += c.vy * dt;
      c.vy += 60 * dt;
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

    // Night falls on the floor; glows and labels stay bright on top of it.
    this.night
      .clear()
      .rect(0, 0, WORLD.w, FLOOR.h * TILE)
      .fill({ color: 0x0b1030, alpha: dark * 0.32 });
  }

  private burst(r: { x: number; y: number; w: number; h: number }): void {
    if (this.opts.reducedMotion) return;
    const c = px({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    const colors = [0xff6b6b, 0xffd43b, 0x69db7c, 0x4dabf7, 0xda77f2];
    for (let i = 0; i < 50; i++) {
      const g = new Graphics().rect(0, 0, 1, 2).fill(colors[i % colors.length] ?? 0xffffff);
      g.position.set(c.x, c.y - 10);
      this.overlay.addChild(g);
      this.confetti.push({
        g,
        vx: (Math.random() - 0.5) * 80,
        vy: -Math.random() * 80 - 20,
        life: 1.6 + Math.random(),
      });
    }
  }
}
