import { describe, expect, it } from 'vitest';

import { WEATHERS, WEATHER_SLOT_MS, overrideFrom, skyAt, weatherOf, type Weather } from './sky.js';

const at = (h: number, m = 0, day = 4, month = 5) => new Date(2026, month, day, h, m);

describe('sky', () => {
  it('lights the office by day and darkens it at night, smoothly through dusk', () => {
    const noon = skyAt(at(12, 15), { weather: 'clear' });
    expect(noon.sun.up).toBe(true);
    expect(noon.sun.altitude).toBeGreaterThan(0.99);
    expect(noon.room.beam).toBeGreaterThan(0.9);
    expect(noon.room.dark).toBeLessThan(0.05);

    const midnight = skyAt(at(0), { weather: 'clear' });
    expect(midnight.sun.up).toBe(false);
    expect(midnight.nightfall).toBe(1);
    expect(midnight.room.beam).toBe(0);
    expect(midnight.room.dark).toBe(1);

    // From late afternoon into the night, it only ever gets darker, with no jumps.
    let last = -1;
    for (let m = 16 * 60; m <= 21 * 60; m += 5) {
      const s = skyAt(at(Math.floor(m / 60), m % 60), { weather: 'clear' });
      expect(s.room.dark).toBeGreaterThanOrEqual(last);
      if (last >= 0) expect(s.room.dark - last).toBeLessThan(0.08);
      last = s.room.dark;
    }
  });

  it('moves the sun left to right through the day, low and warm at the ends', () => {
    const morning = skyAt(at(8), { weather: 'clear' });
    const evening = skyAt(at(17), { weather: 'clear' });
    expect(morning.sun.across).toBeLessThan(0.5);
    expect(evening.sun.across).toBeGreaterThan(0.5);
    expect(morning.sun.altitude).toBeLessThan(0.6);
  });

  it('follows the real moon phase', () => {
    // Full moon on 2024-01-25, new moon on 2024-01-11.
    expect(skyAt(new Date(Date.UTC(2024, 0, 25, 18))).moon.lit).toBeGreaterThan(0.98);
    expect(skyAt(new Date(Date.UTC(2024, 0, 11, 12))).moon.lit).toBeLessThan(0.02);
    const late = skyAt(new Date(2024, 0, 25, 23), { weather: 'clear' });
    expect(late.moon.visible).toBe(true);
    expect(skyAt(new Date(2024, 0, 25, 12)).moon.visible).toBe(false);
  });

  it('picks the same weather for everyone, mostly clear, and snow only in winter', () => {
    expect(skyAt(at(10, 7)).weather).toBe(skyAt(at(10, 7)).weather);
    const counts = new Map<Weather, number>();
    for (let slot = 0; slot < 4000; slot++) {
      const w = weatherOf(slot, 5);
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    expect(counts.get('snow')).toBeUndefined();
    const clear = counts.get('clear') ?? 0;
    for (const w of WEATHERS) expect(clear).toBeGreaterThanOrEqual(counts.get(w) ?? 0);
    expect(counts.get('storm')).toBeGreaterThan(0);
    const winter = new Set(Array.from({ length: 400 }, (_, s) => weatherOf(s, 0)));
    expect(winter.has('snow')).toBe(true);
  });

  it('blends into the next weather at the end of each slot instead of switching', () => {
    // Find a slot boundary where the weather changes from clear to something wetter.
    let slot = 1000;
    while (!(weatherOf(slot, 5) === 'clear' && weatherOf(slot + 1, 5) === 'rain')) slot++;
    const end = (slot + 1) * WEATHER_SLOT_MS;
    const before = skyAt(new Date(end - 120_000)).look.rain;
    const during = skyAt(new Date(end - 45_000)).look.rain;
    const after = skyAt(new Date(end + 1000)).look.rain;
    expect(before).toBe(0);
    expect(during).toBeGreaterThan(0);
    expect(during).toBeLessThan(after);
  });

  it('flashes lightning only in storms', () => {
    const base = Date.UTC(2026, 5, 4, 12);
    const flashes = (weather: Weather) => {
      let n = 0;
      for (let ms = 0; ms < 10 * 60_000; ms += 50) {
        if (skyAt(new Date(base + ms), { weather }).flash > 0) n++;
      }
      return n;
    };
    expect(flashes('storm')).toBeGreaterThan(10);
    expect(flashes('rain')).toBe(0);
    expect(flashes('clear')).toBe(0);
  });

  it('dims the room in heavy weather and keeps every number in range', () => {
    const sunny = skyAt(at(12), { weather: 'clear' });
    const stormy = skyAt(at(12), { weather: 'storm' });
    expect(stormy.room.dark).toBeGreaterThan(sunny.room.dark + 0.3);
    expect(stormy.room.beam).toBe(0);
    for (let h = 0; h < 24; h += 0.5)
      for (const weather of WEATHERS) {
        const s = skyAt(at(Math.floor(h), (h % 1) * 60), { weather });
        for (const v of [s.daylight, s.nightfall, s.room.dark, s.room.beam, s.flash])
          expect(v >= 0 && v <= 1).toBe(true);
      }
  });

  it('reads a demo override from the address', () => {
    expect(overrideFrom('?weather=storm&hour=21.5')).toEqual({ weather: 'storm', hour: 21.5 });
    expect(overrideFrom('?weather=lava&hour=99')).toEqual({});
    expect(skyAt(at(12), { hour: 23 }).sun.up).toBe(false);
  });
});
