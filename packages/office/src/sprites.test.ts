import { describe, expect, it } from 'vitest';

import { FLOOR, TILE, WALL_TILES } from './layout.js';
import {
  CLEAR,
  blueprint,
  bookshelf,
  bubble,
  chair,
  cleanText,
  clockFace,
  coffeeMachine,
  desk,
  floorBitmap,
  folder,
  fromGrid,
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
  type Pose,
} from './sprites.js';
import { toolGlow } from './state.js';

describe('sprites', () => {
  it('builds every person pose, facing and hair style at 12x17', () => {
    const poses: Pose[] = ['stand', 'walk1', 'walk2', 'type1', 'type2'];
    for (const style of ['short', 'long', 'bun'] as const)
      for (const facing of ['front', 'back'] as const)
        for (const pose of poses) {
          const b = person({ ...lookFor('engineer', 0x2f9e44), style }, { pose, facing });
          expect([b.w, b.h]).toEqual([12, 17]);
        }
  });

  it('recolours the shirt and closes eyes when asleep', () => {
    const look = { ...lookFor('pm', 0xd9480f), style: 'short' as const };
    const awake = person(look);
    const asleep = person(look, { eyesClosed: true });
    expect(getPx(awake, 4, 10)).toBe(0xd9480f);
    expect(getPx(awake, 4, 5)).toBe(0x1b1b24);
    expect(getPx(asleep, 4, 5)).not.toBe(0x1b1b24);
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

  it('draws the floor and window wall at the right size', () => {
    const f = floorBitmap();
    expect([f.w, f.h]).toEqual([FLOOR.w * TILE, FLOOR.h * TILE]);
    expect(f.px.every((c) => c !== CLEAR)).toBe(true);
    const w = wallBitmap(0.2, [[100, 140]]);
    expect([w.w, w.h]).toEqual([FLOOR.w * TILE, WALL_TILES * TILE]);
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
