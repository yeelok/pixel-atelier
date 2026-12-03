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

import { Crowd, type AgentInput, type Moment } from './behavior.js';
import {
  FEET,
  ROLE_COLOR,
  ROLE_LABEL,
  TILE,
  WALL_TILES,
  deskOf,
  folderSlot,
  planFor,
  type Plan,
  type Point,
  type ZoneId,
} from './layout.js';
import {
  CLEAR,
  RACK_LEDS,
  blueprint,
  bubble,
  chair,
  clockFace,
  corkBoard,
  desk,
  drawText,
  floorBitmap,
  folder,
  furnitureBitmap,
  gameScreen,
  GAME_FPS,
  GAME_FRAMES,
  icon,
  hash,
  lookFor,
  mix as mixColor,
  monitorBack,
  mug,
  nameTag,
  person,
  rug,
  textBitmap,
  TV_SCREEN,
  tvFrame,
  cityBitmap,
  cloudBitmap,
  panes,
  skyBitmap,
  wallFrameBitmap,
  WINDOW,
  whiteboard,
  type Bitmap,
  type Look,
} from './sprites.js';
import { hash01, skyAt, type SkyOverride, type SkyState } from './sky.js';
import {
  countdown,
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
  /** Fix the weather or the hour, e.g. for a demo (see `overrideFrom`). */
  sky?: SkyOverride;
};

/** Cloud sprites made per plan; how many show depends on the cloud cover. */
const MAX_CLOUDS = 16;
/** How far the sunbeams reach onto the floor (pixels). */
const BEAM_DEPTH = 44;

/** How recently a deploy must have landed for the team to cheer (ms). */
const CHEER_MS = 3500;
/** The scene in art pixels: the floor, with the window wall above it (negative y). */
const worldOf = (plan: Plan) => ({
  w: plan.floor.w * TILE,
  top: -WALL_TILES * TILE,
  h: (plan.floor.h + WALL_TILES) * TILE,
});
const STATUS_DOT: Record<OfficeAgent['status'], number> = {
  working: 0x51cf66,
  thinking: 0xfcc419,
  waiting: 0x339af0,
  stuck: 0xff6b6b,
  idle: 0x868e96,
  on_break: 0xffa94d,
};

type Span = [number, number];

/** Muted shirts for background staff, so the agents' role colours stand out. */
const STAFF_SHIRTS = [0x8d7b68, 0x6f8f8a, 0x8a7f9e, 0x9a8c6a, 0x7d8a99, 0x9e7f7f];

/**
 * Background staff work for a while, then take a break, each on their own seeded rhythm. They
 * are scenery: they never count as factory agents.
 */
function staffStatus(id: string, t: number): 'working' | 'idle' {
  const h = hash(id);
  const period = 70 + (h % 50);
  const phase = (h >>> 8) % period;
  return (t + phase) % period < period * 0.65 ? 'working' : 'idle';
}

/** Hung on the window wall, in world pixels: what, where, and the plain-wall span behind it. */
function hangings(plan: Plan) {
  const h = plan.wall;
  const at = (x: number | undefined, y: number, before: number, after: number) =>
    x === undefined ? null : { x, y, solid: [x - before, x + after] as Span };
  return {
    whiteboard: at(h.whiteboard, -48, 4, 34),
    clock: { x: h.clock, y: -58, solid: [h.clock - 3, h.clock + 18] as Span },
    blueprint: at(h.blueprint, -50, 3, 29),
    tv: { x: h.tv, y: -52, w: 40, h: 24, solid: [h.tv - 4, h.tv + 44] as Span },
    fame: { x: h.fame, y: -54, w: 48, h: 30, solid: [h.fame - 4, h.fame + 52] as Span },
  };
}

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
  mug: Sprite;
  steam: Graphics;
  glow: Graphics;
  tag: Dynamic;
  bubble: Dynamic;
  icon: Dynamic;
  look: Look;
  seat: Point;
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
  /** Background staff at the spare team desks (not agents: no tag, not clickable). */
  private readonly staff = new Map<string, AgentView>();
  /** Staff who have stepped away while a temp hire uses their desk. */
  private readonly benched = new Set<string>();
  private readonly folders = new Map<string, FolderView>();
  private readonly textures = new Map<string, Texture>();
  /** The view through the window wall: sky, clouds, city and weather, with the frame on top. */
  private readonly view = new Container();
  private readonly skyLayer = new Dynamic(0, 0);
  private readonly clouds = new Container();
  private readonly cloudMask = new Graphics();
  private readonly city = new Dynamic(0, 0);
  private readonly weather = new Graphics();
  private readonly wall = new Dynamic(0, 0);
  /** Sunbeams on the floor under the windows, lamp light at night, and lightning. */
  private beams = new Graphics();
  private readonly lamps = new Graphics();
  private readonly flash = new Graphics();
  private lightKey = '';
  private readonly clock = new Dynamic(0, 0);
  private readonly tvText = new Dynamic(0.5, 0.5);
  private readonly fame = new Dynamic(0, 0);
  private readonly leds = new Graphics();
  private readonly ciLamp = new Graphics();
  private readonly racks: Point[] = [];
  /** The game playing on each TV, and where in its loop each one is. */
  private readonly screens: { s: Sprite; phase: number }[] = [];
  /** The floor plan in use: it follows the shape of the screen (S4-Q47). */
  private plan: Plan;
  private crowd: Crowd;
  /** Folders jump straight to their places after the plan changes. */
  private snapFolders = false;
  private readonly confetti: { g: Graphics; vx: number; vy: number; life: number }[] = [];
  private readonly seenCelebrations = new Set<string>();
  private selected: OfficeSelection | null = null;
  private followId: string | null = null;
  private time = 0;
  private fitScale = 1;
  /** The viewer panned or zoomed, so a resize keeps their view instead of refitting. */
  private moved = false;
  private drag: { x: number; y: number; wx: number; wy: number } | null = null;
  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = this.app.canvas.getBoundingClientRect();
    this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
  };

  private constructor(
    private readonly app: Application,
    private readonly opts: RendererOptions,
  ) {
    this.plan = planFor(app.screen.width, app.screen.height);
    this.crowd = this.newCrowd();
  }

  private newCrowd(): Crowd {
    return new Crowd(this.plan, undefined, { wander: !this.opts.reducedMotion });
  }

  /** The floor plan on screen now. */
  get layout(): Plan {
    return this.plan;
  }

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
        if (Date.now() - c.at < 10_000) this.burst(this.plan.zones.ops.rect);
      }
    }
    const shipped = state.shipped.slice(-3).map((s) => s.title.slice(0, 10).toUpperCase());
    this.fame.set(`fame:${shipped.join('|')}:${String(state.shipped.length)}`, () => {
      const fame = hangings(this.plan).fame;
      const b = corkBoard(fame.w, fame.h);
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
    const r = this.plan.zones[id].rect;
    const c = px({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    const s = Math.max(this.fitScale * 2, 3);
    this.moved = true;
    this.world.scale.set(s);
    this.world.position.set(
      this.app.screen.width / 2 - c.x * s,
      this.app.screen.height / 2 - c.y * s,
    );
  }

  fit(): void {
    const world = worldOf(this.plan);
    const s = Math.min(this.app.screen.width / world.w, this.app.screen.height / world.h);
    // Half steps keep pixels even on high-density screens; only drop below 2× on small ones.
    // The plan was sized for this zoom, so the floor fills the screen.
    const scale = s >= 2 ? Math.floor(s * 2) / 2 : s;
    this.fitScale = scale;
    this.moved = false;
    this.world.scale.set(scale);
    this.world.position.set(
      Math.round((this.app.screen.width - world.w * scale) / 2),
      Math.round((this.app.screen.height - world.h * scale) / 2 - world.top * scale),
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
    this.addStaff();
    this.fit();

    stage.eventMode = 'static';
    stage.hitArea = this.app.screen;
    stage.on('pointerdown', (e) => {
      this.drag = { x: e.global.x, y: e.global.y, wx: this.world.x, wy: this.world.y };
    });
    stage.on('pointermove', (e) => {
      if (!this.drag) return;
      this.followId = null;
      this.moved = true;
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
      const next = planFor(this.app.screen.width, this.app.screen.height, this.plan);
      if (next !== this.plan) this.relayout(next);
      else if (!this.moved) this.fit();
    });
    this.app.ticker.add((t) => {
      this.tick(t.deltaMS / 1000);
    });
  }

  private zoomAt(sx: number, sy: number, k: number): void {
    this.moved = true;
    const s = Math.max(this.fitScale * 0.6, Math.min(10, this.world.scale.x * k));
    const wx = (sx - this.world.x) / this.world.scale.x;
    const wy = (sy - this.world.y) / this.world.scale.y;
    this.world.scale.set(s);
    this.world.position.set(sx - wx * s, sy - wy * s);
  }

  /**
   * Move into another floor plan: clear the room and draw the new one. Everyone is back at
   * their desk and every folder in its room; nobody walks in through the door again.
   */
  private relayout(plan: Plan): void {
    this.plan = plan;
    for (const id of [...this.agents.keys()]) this.dropAgent(id);
    for (const id of [...this.staff.keys()]) this.dropAgent(id, this.staff);
    this.benched.clear();
    for (const id of [...this.folders.keys()]) this.dropFolder(id);
    const keep = new Set<Container>([
      this.view,
      this.clock.sprite,
      this.tvText.sprite,
      this.fame.sprite,
    ]);
    for (const c of [...this.backdrop.removeChildren(), ...this.actors.removeChildren()])
      if (!keep.has(c)) c.destroy({ children: true });
    this.racks.length = 0;
    this.screens.length = 0;
    this.followId = null;
    this.crowd = this.newCrowd();
    this.drawRoom();
    this.drawFurniture();
    this.addStaff();
    if (this.state) {
      this.syncAgents(this.state, false);
      this.syncFolders(this.state);
      this.snapFolders = true;
    }
    this.fit();
  }

  private drawRoom(): void {
    const plan = this.plan;
    const wallHung = hangings(plan);
    const floor = new Sprite(this.tex(`floor:${plan.id}`, () => floorBitmap(plan)));
    this.backdrop.addChild(floor);
    this.drawWindows(plan);
    // Rugs in your office and the hall lounge.
    for (const [key, w, h, color, at] of [
      ['rug', 72, 40, 0x9c3d3d, { x: plan.ownerDesk.x * TILE, y: plan.ownerDesk.y * TILE + 4 }],
      ['hallRug', 88, 44, 0x3f6b73, { x: plan.lounge.x * TILE, y: plan.lounge.y * TILE }],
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
    const { whiteboard: wb, blueprint: bp, tv, clock, fame } = wallHung;
    if (wb) hang('whiteboard', () => whiteboard(), wb.x, wb.y);
    if (bp) hang('blueprint', blueprint, bp.x, bp.y);
    hang('tv', () => tvFrame(tv.w, tv.h, 0x0b1d13), tv.x, tv.y);
    this.clock.sprite.position.set(clock.x + 2, clock.y + 2);
    this.tvText.sprite.position.set(tv.x + tv.w / 2, tv.y + tv.h / 2);
    this.fame.sprite.position.set(fame.x, fame.y);
    this.backdrop.addChild(this.clock.sprite, this.tvText.sprite, this.fame.sprite);
  }

  /** The window wall: the view's layers, its frame, and the cloud sprites for this plan. */
  private drawWindows(plan: Plan): void {
    const w = plan.floor.w * TILE;
    this.view.position.set(0, worldOf(plan).top);
    this.view.eventMode = 'none';
    if (this.view.children.length === 0) {
      this.view.addChild(
        this.skyLayer.sprite,
        this.clouds,
        this.cloudMask,
        this.city.sprite,
        this.weather,
        this.wall.sprite,
      );
      this.clouds.mask = this.cloudMask;
    }
    this.cloudMask
      .clear()
      .rect(0, WINDOW.top, w, WINDOW.bottom - WINDOW.top)
      .fill(0xffffff);
    for (const c of this.clouds.removeChildren()) c.destroy();
    for (let i = 0; i < MAX_CLOUDS; i++) {
      const variant = i % 6;
      const c = new Sprite(this.tex(`cloud:${String(variant)}`, () => cloudBitmap(variant)));
      c.anchor.set(0, 1);
      c.visible = false;
      this.clouds.addChild(c);
    }
    const h = hangings(plan);
    const solid = [h.whiteboard, h.clock, h.blueprint, h.tv, h.fame].flatMap((x) =>
      x ? [x.solid] : [],
    );
    this.wall.set(`frame:${plan.id}`, () => wallFrameBitmap(plan, solid));
    this.backdrop.addChild(this.view);
  }

  /**
   * Weather and light for this frame: the sky (redrawn when it changes), drifting clouds, rain
   * or snow on the glass, fog, lightning, sunbeams on the floor and lamp light at night.
   */
  private drawSky(sky: SkyState, now: number, minute: string): void {
    const plan = this.plan;
    const w = plan.floor.w * TILE;
    const motion = !this.opts.reducedMotion;
    const t = motion ? now / 1000 : 0;
    const look = sky.look;
    const q = (v: number, n = 20) => String(Math.round(v * n));
    // Stars twinkle every couple of seconds at night.
    const beat = motion && sky.nightfall > 0.1 ? Math.floor(now / 2500) : 0;
    this.skyLayer.set(
      `sky:${plan.id}:${minute}:${sky.weather}:${q(look.cover)}:${q(look.heavy)}:${q(look.fog)}:${String(beat)}`,
      () => skyBitmap(w, sky, beat),
    );
    this.city.set(`city:${plan.id}:${q(sky.nightfall)}:${q(look.fog, 10)}:${q(look.dim, 10)}`, () =>
      cityBitmap(w, sky),
    );

    // Clouds drift right, faster in a storm; more of them as the sky clouds over.
    const shown = Math.round(2 + look.cover * (MAX_CLOUDS - 2));
    const span = w + 120;
    const band = WINDOW.bottom - WINDOW.top;
    let tint = mixColor(0xffffff, 0x5c6370, look.heavy);
    tint = mixColor(tint, 0x3a3f55, sky.nightfall * 0.85);
    if (sky.sun.up && sky.sun.altitude < 0.35) {
      tint = mixColor(tint, 0xffb08a, ((0.35 - sky.sun.altitude) / 0.35) * 0.55 * (1 - look.heavy));
    }
    for (const [i, c] of this.clouds.children.entries()) {
      if (!(c instanceof Sprite)) continue;
      c.visible = i < shown;
      if (!c.visible) continue;
      const speed = (1.2 + hash01(i, 1) * 2.4) * (1 + look.storm * 2 + look.rain * 0.5);
      c.x = Math.round(((hash01(i, 2) * span + t * speed) % span) - 60);
      c.y = Math.round(WINDOW.top + 8 + hash01(i, 3) * band * 0.6);
      c.tint = tint;
      c.alpha = (i % 2 ? 0.75 : 0.95) * Math.min(1, 0.6 + look.cover);
    }

    // On the glass: rain streaks, snowflakes, a fog haze and lightning.
    const g = this.weather.clear();
    const day = 1 - sky.nightfall;
    if (look.rain > 0.02) {
      const n = Math.round((look.rain * w) / 8);
      const slant = 0.2 + look.storm * 0.4;
      const color = mixColor(0xa4b8da, 0xe8f0ff, day);
      for (let i = 0; i < n; i++) {
        const len = 4 + Math.round(hash01(i, 5) * 3 + look.storm * 3);
        const speed = (70 + hash01(i, 4) * 50) * (1 + look.storm * 0.5);
        const y0 = ((hash01(i, 7) * (band + len) + t * speed) % (band + len)) - len;
        const x0 = hash01(i, 6) * w;
        for (let k = 0; k < len; k++) {
          const y = Math.floor(WINDOW.top + y0 + k);
          if (y < WINDOW.top || y >= WINDOW.bottom) continue;
          const x = Math.floor((x0 + (y0 + k) * slant + w) % w);
          g.rect(x, y, 1, 1);
        }
      }
      g.fill({ color, alpha: 0.45 + look.rain * 0.3 });
    }
    if (look.snow > 0.02) {
      const n = Math.round((look.snow * w) / 7);
      for (let i = 0; i < n; i++) {
        const speed = 5 + hash01(i, 4) * 6;
        const y = Math.floor(WINDOW.top + ((hash01(i, 7) * band + t * speed) % band));
        const x = Math.floor(hash01(i, 6) * w + Math.sin(t * 1.3 + i) * 2);
        const size = i % 4 === 0 ? 2 : 1;
        g.rect(x, y, size, size);
      }
      g.fill({ color: 0xffffff, alpha: 0.9 });
    }
    if (look.fog > 0.02) {
      g.rect(0, WINDOW.top, w, band).fill({
        color: mixColor(0x3b4050, 0xc9ced6, day),
        alpha: look.fog * 0.75,
      });
    }
    const flash = motion ? sky.flash : 0;
    if (flash > 0) g.rect(0, WINDOW.top, w, band).fill({ color: 0xffffff, alpha: flash * 0.8 });
    this.flash.clear();
    if (flash > 0) {
      this.flash.rect(0, 0, w, plan.floor.h * TILE).fill({ color: 0xdbe4ff, alpha: flash * 0.22 });
    }

    // Sunbeams and lamp light change slowly: redraw them only when they change.
    const key = `${plan.id}:${minute}:${q(sky.room.beam)}:${q(sky.room.dark)}`;
    if (key === this.lightKey) return;
    this.lightKey = key;
    this.beams.clear();
    if (sky.room.beam > 0.02) {
      const h = hangings(plan);
      const solid = [h.whiteboard, h.clock, h.blueprint, h.tv, h.fame].flatMap((x) =>
        x ? [x.solid] : [],
      );
      // The sun is on the left in the morning, so the light leans right, and the other way round.
      const lean = (0.5 - sky.sun.across) * BEAM_DEPTH * 1.2;
      const color = mixColor(0xfff0c2, 0xffc27a, 1 - sky.sun.altitude);
      const slices = 4;
      for (const [x0, x1] of panes(plan, solid)) {
        for (let k = 0; k < slices; k++) {
          const a = k / slices;
          const b = (k + 1) / slices;
          const y0 = a * BEAM_DEPTH;
          const y1 = b * BEAM_DEPTH;
          this.beams
            .poly([
              x0 + lean * a - 4 * a,
              y0,
              x1 + lean * a + 4 * a,
              y0,
              x1 + lean * b + 4 * b,
              y1,
              x0 + lean * b - 4 * b,
              y1,
            ])
            .fill({ color, alpha: sky.room.beam * 0.3 * (1 - a) });
        }
      }
    }
    this.lamps.clear();
    const dark = sky.room.dark;
    if (dark > 0.3) {
      for (const f of plan.furniture) {
        if (f.kind !== 'lamp') continue;
        const p = px(f.at);
        for (const [rx, ry] of [
          [24, 11],
          [16, 7],
          [9, 4],
        ] as const) {
          this.lamps
            .ellipse(p.x, p.y, rx, ry)
            .fill({ color: 0xffc078, alpha: (dark - 0.3) * 0.12 });
        }
        this.lamps.circle(p.x, p.y - 19, 5).fill({ color: 0xffd8a8, alpha: (dark - 0.3) * 0.35 });
      }
    }
  }

  private drawFurniture(): void {
    for (const f of this.plan.furniture) {
      const key =
        f.kind === 'shelf'
          ? `shelf${String(f.variant ?? 1)}`
          : `${f.kind}:${String(f.w)}:${String(f.variant ?? 0)}`;
      // Rugs lie on the floor, under everyone.
      const tv = this.place(
        key,
        () => furnitureBitmap(f),
        f.at,
        f.kind === 'rug' ? this.backdrop : this.actors,
      );
      if (f.kind === 'rack') this.racks.push(px(f.at));
      if (f.kind === 'tv') this.addScreen(tv);
      if (f.kind === 'bench') this.ciLamp.position.set(f.at.x * TILE + 9, f.at.y * TILE - 12);
    }
    this.glows.addChild(this.leds, this.ciLamp, this.lamps, this.flash);
    // Sunbeams fall on the floor and rugs, under the furniture and people.
    this.beams = new Graphics();
    this.beams.eventMode = 'none';
    this.backdrop.addChild(this.beams);
    this.lightKey = '';

    // Your desk, where gate folders land; the chair is yours.
    const od = this.plan.ownerDesk;
    const o = px(od);
    const ownerChair = this.place('chair', chair, { x: od.x, y: od.y - 0.1 });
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

  private dropAgent(id: string, from = this.agents): void {
    const v = from.get(id);
    if (!v) return;
    for (const s of [v.root, v.desk, v.monitor, v.chair, v.mug, v.steam, v.glow])
      s.destroy({ children: true });
    v.tag.destroy();
    v.bubble.destroy();
    v.icon.destroy();
    from.delete(id);
    this.crowd.remove(id);
  }

  private dropFolder(id: string): void {
    const f = this.folders.get(id);
    if (!f) return;
    f.sprite.destroy();
    f.glow.destroy();
    this.folders.delete(id);
  }

  /** `arrive`: temp hires walk in from the door (not when the plan changes under them). */
  private syncAgents(state: OfficeState, arrive = true): void {
    for (const id of [...this.agents.keys()]) if (!(id in state.agents)) this.dropAgent(id);
    for (const a of Object.values(state.agents)) {
      if (this.agents.has(a.id)) continue;
      const temps = [...this.agents.values()].filter(
        (v) => v.root.label === `temp:${a.role}`,
      ).length;
      const seat = deskOf(this.plan, a.role, a.temp ? temps + 1 : 0);
      // Temp hires come in through the entrance, side by side rather than stacked.
      const door = this.plan.door;
      const start =
        a.temp && arrive ? { x: door.x - 0.6 + (temps % 3) * 0.6, y: door.y + 0.3 } : seat;
      this.agents.set(a.id, this.makeAgent(a, seat));
      this.crowd.add(a.id, seat, start);
    }
  }

  /** A desk with its chair and monitor, facing the room. */
  private makeDesk(seat: Point): { chair: Sprite; desk: Sprite; monitor: Sprite } {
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
    monitor.position.set(Math.round(s.x + 7), Math.round(s.y + 7));
    monitor.zIndex = s.y + FEET + 0.6;
    for (const sp of [chairSprite, deskSprite, monitor]) sp.eventMode = 'none';
    this.actors.addChild(chairSprite, deskSprite, monitor);
    return { chair: chairSprite, desk: deskSprite, monitor };
  }

  private makeAgent(a: OfficeAgent, seat: Point): AgentView {
    return this.makePerson(a.id, seat, {
      label: a.temp ? `temp:${a.role}` : `core:${a.role}`,
      shirt: ROLE_COLOR[a.role],
      onTap: () => this.opts.onSelect?.({ kind: 'agent', id: a.id }),
    });
  }

  /** Someone at a desk: an agent (clickable) or background staff (not). */
  private makePerson(
    id: string,
    seat: Point,
    o: { label: string; shirt: number; onTap?: () => void },
  ): AgentView {
    const d = this.makeDesk(seat);
    const s = px(seat);
    const mugSprite = new Sprite(this.tex('mug', mug));
    mugSprite.anchor.set(0.5, 1);
    mugSprite.position.set(Math.round(s.x - 7), Math.round(s.y + 7));
    mugSprite.zIndex = s.y + FEET + 0.7;
    mugSprite.visible = false;
    mugSprite.eventMode = 'none';
    const steam = new Graphics();
    steam.position.set(mugSprite.x, mugSprite.y - 5);

    const root = new Container();
    root.label = o.label;
    const shadow = new Graphics().ellipse(0, 0, 7, 2).fill({ color: 0x000000, alpha: 0.25 });
    const ring = new Graphics().ellipse(0, 0, 9, 3).stroke({ width: 1, color: 0xffffff });
    const body = new Sprite();
    body.anchor.set(0.5, 1);
    body.position.set(0, 1);
    root.addChild(shadow, ring, body);
    const onTap = o.onTap;
    if (onTap) {
      root.eventMode = 'static';
      root.cursor = 'pointer';
      root.hitArea = new Rectangle(-9, -24, 18, 26);
      root.on('pointertap', (e) => {
        e.stopPropagation();
        onTap();
      });
    } else root.eventMode = 'none';
    const glow = new Graphics();
    this.actors.addChild(mugSprite, root);
    this.glows.addChild(glow);
    const tag = new Dynamic();
    const bub = new Dynamic();
    const ic = new Dynamic(0, 1);
    this.ui.addChild(steam, tag.sprite, bub.sprite, ic.sprite);
    return {
      root,
      body,
      ring,
      ...d,
      mug: mugSprite,
      steam,
      glow,
      tag,
      bubble: bub,
      icon: ic,
      look: lookFor(id, o.shirt),
      seat,
    };
  }

  /** Spare desks and background staff in the team rooms; they come and go with the plan. */
  private addStaff(): void {
    for (const d of this.plan.staffDesks) {
      if (!d.staffed) {
        this.makeDesk(d.seat);
        continue;
      }
      const shirt = STAFF_SHIRTS[hash(d.id) % STAFF_SHIRTS.length] ?? 0x868e96;
      this.staff.set(d.id, this.makePerson(d.id, d.seat, { label: 'staff', shirt }));
      this.crowd.add(d.id, d.seat);
    }
  }

  /**
   * Temp hires sit at the spare desks nearest their team, so a staffer whose desk a temp takes
   * steps away (desk and all) and comes back when the temp leaves.
   */
  private benchStaff(): void {
    const taken = [...this.agents.values()].map((v) => v.seat);
    for (const [id, v] of this.staff) {
      const clash = taken.some(
        (s) => Math.abs(s.x - v.seat.x) < 1.7 && Math.abs(s.y - v.seat.y) < 2,
      );
      if (clash === this.benched.has(id)) continue;
      for (const sp of [v.root, v.desk, v.monitor, v.chair, v.steam, v.glow]) sp.visible = !clash;
      if (clash) {
        v.mug.visible = false;
        v.steam.clear();
        v.glow.clear();
        for (const d of [v.tag, v.bubble, v.icon]) d.set(null, () => ({ w: 0, h: 0, px: [] }));
        this.crowd.remove(id);
        this.benched.add(id);
      } else {
        this.crowd.add(id, v.seat);
        this.benched.delete(id);
      }
    }
  }

  private syncFolders(state: OfficeState): void {
    for (const id of [...this.folders.keys()]) if (!(id in state.folders)) this.dropFolder(id);
    for (const f of Object.values(state.folders)) {
      let v = this.folders.get(f.runId);
      if (!v || v.color !== f.color || v.paused !== f.paused) {
        v?.sprite.destroy();
        v?.glow.destroy();
        v = this.makeFolder(f, v?.pos ?? folderSlot(this.plan, 'reception', 0));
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

  private frame(id: string, v: AgentView, m: Moment): Texture {
    const motion = !this.opts.reducedMotion;
    const frame = motion ? m.frame : 0;
    const blink = motion && m.blink;
    const key = `p:${id}:${m.pose}:${String(frame)}:${m.facing}:${String(m.seated)}:${String(m.carry)}:${String(blink)}`;
    return this.tex(key, () =>
      person(v.look, {
        pose: m.pose,
        frame,
        facing: m.facing,
        seated: m.seated,
        carry: m.carry,
        blink,
      }),
    );
  }

  /** A game on the TV `tv`, drawn over its screen and played in `tick`. */
  private addScreen(tv: Sprite): void {
    const s = new Sprite(this.tex('game:0', () => gameScreen(0)));
    s.position.set(tv.x - tv.width / 2 + TV_SCREEN.x, tv.y - tv.height + TV_SCREEN.y);
    s.zIndex = tv.zIndex + 0.01;
    s.eventMode = 'none';
    this.actors.addChild(s);
    // TVs in different places are at different points in the game.
    this.screens.push({ s, phase: hash(`${String(tv.x)},${String(tv.y)}`) % GAME_FRAMES });
  }

  // ---------- animation ----------

  private tick(dt: number): void {
    this.time += dt;
    // The TVs play their game (a still frame with reduced motion).
    for (const { s, phase } of this.screens) {
      const frame = this.opts.reducedMotion
        ? 0
        : (Math.floor(this.time * GAME_FPS) + phase) % GAME_FRAMES;
      s.texture = this.tex(`game:${String(frame)}`, () => gameScreen(frame));
    }
    const state = this.state;
    if (!state) return;
    const now = Date.now();
    const date = new Date(now);
    const motion = !this.opts.reducedMotion;
    const sky = skyAt(date, this.opts.sky);
    const dark = sky.room.dark;

    // The view, weather and light follow real time; the clock is redrawn once a minute.
    const minute = `${String(date.getHours())}:${String(date.getMinutes())}`;
    const plan = this.plan;
    this.drawSky(sky, now, minute);
    this.clock.set(`clock:${minute}`, () => clockFace(date.getHours(), date.getMinutes()));

    // People: the crowd decides where everyone is and what they're doing.
    const cheer = state.celebrations.some((c) => now - c.at < CHEER_MS);
    const inputs: AgentInput[] = Object.values(state.agents).map((a) => ({
      id: a.id,
      status: a.status,
      location: a.location,
      cheer,
    }));
    this.benchStaff();
    const staffInputs: AgentInput[] = [...this.staff.keys()]
      .filter((id) => !this.benched.has(id))
      .map((id) => ({
        id,
        status: staffStatus(id, this.time),
        location: 'desk',
      }));
    this.crowd.step(motion ? dt : 1000, [...inputs, ...staffInputs]);
    for (const [i, a] of Object.values(state.agents).entries()) {
      const v = this.agents.get(a.id);
      const m = this.crowd.look(a.id, inputs[i]);
      if (!v || !m) continue;
      if (m.gone) {
        this.opts.onAgentGone?.(a.id);
        continue;
      }
      const label = ROLE_LABEL[a.role].toUpperCase() + (a.temp ? ' (TEMP)' : '');
      this.drawPerson(a.id, v, m, {
        status: a.status,
        tag: { label, color: ROLE_COLOR[a.role] },
        deskBubble: visibleBubble(a, now),
        tool: a.tool,
        glow: true,
        selected: this.selected?.kind === 'agent' && this.selected.id === a.id,
        dark,
      });
    }
    for (const [i, input] of staffInputs.entries()) {
      const v = this.staff.get(input.id);
      const m = this.crowd.look(input.id, staffInputs[i]);
      if (!v || !m) continue;
      this.drawPerson(input.id, v, m, {
        status: input.status,
        tag: null,
        deskBubble: null,
        tool: null,
        // Scenery: no monitor glow, which would read as a status and draw the eye.
        glow: false,
        selected: false,
        dark,
      });
    }
    if (this.followId) {
      const m = this.crowd.look(this.followId);
      if (m) {
        const p = px(m.pos);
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
    const ownerDesk = plan.ownerDesk;
    const deskTop = ownerDesk.y * TILE + 1;
    const snap = this.snapFolders;
    this.snapFolders = false;
    for (const f of Object.values(state.folders).sort((a, b) => (a.runId < b.runId ? -1 : 1))) {
      const v = this.folders.get(f.runId);
      if (!v) continue;
      let target: Point;
      if (f.atGate) {
        target = { x: ownerDesk.x - 0.7 + (gateIndex % 4) * 0.45, y: deskTop / TILE };
        gateIndex++;
      } else {
        const i = (perZone[f.zone] = (perZone[f.zone] ?? -1) + 1);
        target = folderSlot(plan, f.zone, i);
      }
      const k = snap ? 1 : Math.min(1, dt * 2.5);
      v.pos.x += (target.x - v.pos.x) * k;
      v.pos.y += (target.y - v.pos.y) * k;
      const p = px(v.pos);
      v.sprite.position.set(Math.round(p.x), Math.round(p.y));
      v.sprite.zIndex = f.atGate ? ownerDesk.y * TILE + 20 : p.y;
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
      .rect(0, 0, plan.floor.w * TILE, plan.floor.h * TILE)
      .fill({
        color: mixColor(0x0b1030, 0x2b3445, sky.look.heavy * sky.look.cover),
        alpha: dark * 0.32,
      });
  }

  /** Place one person and their tag, bubble, icon, coffee and monitor glow for this frame. */
  private drawPerson(
    id: string,
    v: AgentView,
    m: Moment,
    o: {
      status: OfficeAgent['status'];
      tag: { label: string; color: number } | null;
      deskBubble: string | null;
      tool: string | null;
      /** Light the desk with the monitor's glow while working (named agents only). */
      glow: boolean;
      selected: boolean;
      dark: number;
    },
  ): void {
    const motion = !this.opts.reducedMotion;
    const p = px(m.pos);
    const feet = { x: Math.round(p.x), y: Math.round(p.y + FEET) };
    v.root.position.set(feet.x, feet.y);
    v.root.zIndex = feet.y + m.zBias;
    v.body.texture = this.frame(id, v, m);
    v.body.y = 1 + (motion ? m.breath : 0);
    v.ring.visible = o.selected;
    const head = feet.y - (m.seated ? 22 : 24);
    const tag = o.tag;
    v.tag.set(tag ? `${tag.label}|${o.status}` : null, () =>
      nameTag(tag?.label ?? '', tag?.color ?? 0, STATUS_DOT[o.status]),
    );
    v.tag.sprite.position.set(feet.x, head - 1);

    // Speech bubble: small talk, the latest tool use, or what the agent is up to.
    const said = m.walking ? null : (m.talk ?? (m.atDesk ? o.deskBubble : null));
    const text =
      said ??
      (o.status === 'thinking' && m.atDesk ? '...' : o.status === 'stuck' ? 'Stuck!' : null);
    v.bubble.set(text, () => bubble(text ?? ''));
    const tagHeight = tag ? v.tag.sprite.height : 0;
    v.bubble.sprite.position.set(feet.x, head - 2 - tagHeight);

    // Floating icon: needs you, stuck, or dozing.
    const iconKey =
      o.status === 'waiting' ? '?' : o.status === 'stuck' ? '!' : m.pose === 'sleep' ? 'z' : null;
    v.icon.set(iconKey, () =>
      iconKey === 'z'
        ? textBitmap('Z', 0xdee2e6)
        : icon(iconKey ?? '?', iconKey === '!' ? 0xe03131 : 0x1c7ed6),
    );
    // The "z" drifts up and fades, then starts again.
    const zt = ((this.time + v.look.hair) % 2.4) / 2.4;
    v.icon.sprite.alpha = iconKey === 'z' && motion ? Math.min(1, (1 - zt) * 2.5) : 1;
    v.icon.sprite.position.set(
      feet.x + 8,
      Math.round(head + 8 - (iconKey === 'z' && motion ? zt * 6 : 0)),
    );

    // A fresh coffee on the desk, steaming.
    v.mug.visible = m.mug;
    v.steam.clear();
    if (m.mug && motion) {
      for (let k = 0; k < 3; k++) {
        const ph = (this.time / 1.8 + k / 3) % 1;
        v.steam
          .rect(Math.round(Math.sin((ph + k) * 6) * 0.8), -Math.round(ph * 6), 1, 1)
          .fill({ color: 0xffffff, alpha: (1 - ph) * 0.6 });
      }
    }

    // Desk monitor glow: coloured by the tool in use while the person works.
    const lit = o.glow && m.atDesk && (o.status === 'working' || o.status === 'thinking');
    v.glow.clear();
    if (lit) {
      const pulse = motion ? 0.85 + Math.sin(this.time * 3 + feet.x) * 0.15 : 1;
      v.glow
        .ellipse(v.monitor.x, v.monitor.y - 4, 12, 7)
        .fill({ color: toolGlow(o.tool), alpha: (0.3 + o.dark * 0.35) * pulse });
    }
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
