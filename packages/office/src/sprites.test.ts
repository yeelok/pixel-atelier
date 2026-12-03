import { describe, expect, it } from 'vitest';

import { samplePlans, TILE, WALL_TILES } from './layout.js';
import {
  CLEAR,
  aquarium,
  arcadeCabinet,
  armchair,
  beanbag,
  coatRack,
  foosballTable,
  pingPongTable,
  sideTable,
  trophyCase,
  tvStand,
  GAME_FRAMES,
  gameScreen,
  TV_SCREEN,
  vendingMachine,
  blueprint,
  bookshelf,
  bubble,
  cabinet,
  chair,
  cleanText,
  clockFace,
  coffeeMachine,
  desk,
  floorLamp,
  floorBitmap,
  folder,
  fromGrid,
  furnitureBitmap,
  getPx,
  glyph,
  icon,
  lookFor,
  monitorBack,
  nameTag,
  person,
  plant,
  serverRack,
  skyColor,
  sofa,
  testBench,
  textBitmap,
  textWidth,
  wallBitmap,
  waterCooler,
  whiteboard,
  PERSON,
  type Pose,
} from './sprites.js';
import { toolGlow } from './state.js';

describe('sprites', () => {
  const look = (style: 'short' | 'long' | 'bun' | 'spiky' = 'short') => ({
    ...lookFor('engineer', 0x2f9e44),
    style,
  });
  const topRow = (b: ReturnType<typeof person>) => {
    for (let y = 0; y < b.h; y++)
      for (let x = 0; x < b.w; x++) if (getPx(b, x, y) !== CLEAR) return y;
    return -1;
  };
  const same = (a: ReturnType<typeof person>, b: ReturnType<typeof person>) =>
    a.px.every((c, i) => c === b.px[i]);

  it('builds every pose, frame, facing and hair style at the person size', () => {
    const poses: Pose[] = [
      'stand',
      'walk',
      'type',
      'think',
      'sleep',
      'sit',
      'cheer',
      'hand',
      'drink',
    ];
    for (const style of ['short', 'long', 'bun', 'spiky'] as const)
      for (const facing of ['front', 'back'] as const)
        for (const pose of poses)
          for (const frame of [0, 1, 2, 3]) {
            const b = person(look(style), { pose, facing, frame, carry: frame === 1 });
            expect([b.w, b.h]).toEqual([PERSON.w, PERSON.h]);
            // Feet always touch the bottom row.
            expect(b.px.slice(-b.w).some((c) => c !== CLEAR)).toBe(true);
          }
  });

  it('animates walking and typing frame by frame', () => {
    const walk = (frame: number) => person(look(), { pose: 'walk', frame });
    expect(same(walk(0), walk(2))).toBe(false);
    // The body dips a pixel as each foot lands.
    expect(topRow(walk(0))).toBe(topRow(walk(1)) + 1);
    const type = (frame: number) => person(look(), { pose: 'type', frame });
    expect(same(type(0), type(1))).toBe(false);
  });

  it('sits lower, blinks, raises arms and carries a mug', () => {
    const standing = person(look());
    expect(topRow(person(look(), { pose: 'sit' }))).toBe(topRow(standing) + 2);
    // Front-facing eyes are at (7,7); a blink closes them.
    expect(getPx(standing, 7, 7)).toBe(0x1b1b24);
    expect(getPx(person(look(), { blink: true }), 7, 7)).not.toBe(0x1b1b24);
    expect(getPx(person(look(), { pose: 'sleep' }), 7, 13)).not.toBe(0x1b1b24);
    // Raised arms reach past the 16-pixel body.
    const cheer = person(look(), { pose: 'cheer' });
    const outside = (b: ReturnType<typeof person>, x: number) =>
      Array.from({ length: b.h }, (_, y) => getPx(b, x, y)).some((c) => c !== CLEAR);
    expect(outside(cheer, 1) && outside(cheer, 18)).toBe(true);
    expect(outside(standing, 1)).toBe(false);
    expect(person(look(), { carry: true }).px).toContain(0xf8f9fa);
    expect(standing.px).not.toContain(0xf8f9fa);
    // The shirt takes the role colour.
    expect(getPx(standing, 7, 13)).toBe(0x2f9e44);
  });

  it('gives each agent a stable look', () => {
    expect(lookFor('temp-engineer-1', 1)).toEqual(lookFor('temp-engineer-1', 1));
  });

  it('builds all furniture without ragged grids', () => {
    const all = [
      desk(),
      monitorBack(),
      chair(),
      plant(),
      coffeeMachine(),
      waterCooler(),
      folder(0xff0000),
      folder(0xff0000, true),
      sofa(),
      floorLamp(),
      cabinet(),
      tvStand(),
      arcadeCabinet(),
      foosballTable(),
      pingPongTable(),
      beanbag(),
      vendingMachine(),
      aquarium(),
      armchair(),
      sideTable(),
      coatRack(),
      trophyCase(),
      bookshelf(),
      serverRack(),
      whiteboard(),
      blueprint(),
      testBench(),
      clockFace(10, 30),
      icon('?', 0x339af0),
    ];
    for (const b of all) {
      expect(b.px).toHaveLength(b.w * b.h);
      expect(b.px.some((c) => c !== CLEAR)).toBe(true);
    }
    expect(() => fromGrid(['kk', 'k'])).toThrow(/not 2 wide/);
  });

  it('plays a looping game on the TV screens', () => {
    const frames = Array.from({ length: GAME_FRAMES }, (_, f) => gameScreen(f));
    for (const b of frames) {
      expect([b.w, b.h]).toEqual([TV_SCREEN.w, TV_SCREEN.h]);
      expect(b.px.every((c) => c !== CLEAR)).toBe(true);
    }
    // Every frame moves something, and the loop comes back round.
    for (const [i, b] of frames.entries())
      expect(b.px).not.toEqual(frames[(i + 1) % GAME_FRAMES]?.px);
    expect(gameScreen(GAME_FRAMES).px).toEqual(frames[0]?.px);
    // The TV shows the first frame when nothing animates it.
    const tv = tvStand();
    expect(getPx(tv, TV_SCREEN.x + 4, TV_SCREEN.y + 5)).toBe(getPx(frames[0] ?? tv, 4, 5));
  });

  it('sizes floor furniture the way the layout says', () => {
    for (const f of samplePlans().flatMap((p) => p.furniture)) {
      const b = furnitureBitmap(f);
      expect([f.kind, b.w, b.h]).toEqual([f.kind, f.w, f.h]);
    }
  });

  it.each(samplePlans())('draws the floor and window wall at size ($id plan)', (plan) => {
    const f = floorBitmap(plan);
    expect([f.w, f.h]).toEqual([plan.floor.w * TILE, plan.floor.h * TILE]);
    expect(f.px.every((c) => c !== CLEAR)).toBe(true);
    const w = wallBitmap(plan, 0.2, [[100, 140]]);
    expect([w.w, w.h]).toEqual([plan.floor.w * TILE, WALL_TILES * TILE]);
    expect(skyColor(0).top).not.toBe(skyColor(1).top);
  });
});

describe('pixel font', () => {
  it('has a 3x5 glyph for every printable character it knows, and ? otherwise', () => {
    for (const ch of 'ABCXYZ0123456789 .,:-_/()!?%+><#*=&@[]|\'"') {
      const g = glyph(ch);
      expect(g).toHaveLength(5);
      for (const row of g) expect(row).toMatch(/^[#.]{3}$/);
    }
    expect(glyph('~')).toEqual(glyph('?'));
    expect(glyph('a')).toEqual(glyph('A'));
  });

  it('measures, cleans and renders text', () => {
    expect(textWidth('AB')).toBe(7);
    expect(cleanText('Writing… ★')).toBe('Writing... *');
    const t = textBitmap('HI\nYOU', 0xffffff);
    expect([t.w, t.h]).toEqual([11, 11]);
    expect(nameTag('PM', 0xff0000, 0x00ff00).h).toBe(9);
    const b = bubble('Editing a very long file name that will not fit.tsx');
    expect(b.w).toBe(textWidth('x'.repeat(28)) + 6);
  });
});

describe('monitor glow', () => {
  it('colours by tool kind', () => {
    expect(toolGlow('Edit')).toBe(toolGlow('Write'));
    expect(toolGlow('Bash')).not.toBe(toolGlow('Read'));
    expect(toolGlow(null)).toBe(toolGlow('Task'));
  });
});
