/**
 * The sky outside the window wall and the light it lets into the office: sun and moon, how dark
 * it is, and the weather. Everything is a pure function of the time, so every screen shows the
 * same sky. The weather changes every quarter of an hour, blending into the next over the last
 * minute and a half of each slot.
 */

export type Weather = 'clear' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog';

export const WEATHERS: readonly Weather[] = ['clear', 'cloudy', 'rain', 'storm', 'snow', 'fog'];

/** How a kind of weather looks, as numbers that blend from one kind to the next (all 0..1). */
export type WeatherLook = {
  /** How much of the sky the clouds cover. */
  cover: number;
  /** How dark and heavy the clouds are (white puffs at 0, storm grey at 1). */
  heavy: number;
  /** Direct sunlight let through, for the sunbeams on the floor. */
  beam: number;
  /** How much darker the office is by day. */
  dim: number;
  rain: number;
  snow: number;
  /** A haze over the glass. */
  fog: number;
  /** Chance that a lightning slot strikes. */
  storm: number;
};

const LOOK: Record<Weather, WeatherLook> = {
  clear: { cover: 0.18, heavy: 0, beam: 1, dim: 0, rain: 0, snow: 0, fog: 0, storm: 0 },
  cloudy: { cover: 0.65, heavy: 0.3, beam: 0.35, dim: 0.15, rain: 0, snow: 0, fog: 0.05, storm: 0 },
  rain: { cover: 0.9, heavy: 0.6, beam: 0, dim: 0.3, rain: 0.6, snow: 0, fog: 0.06, storm: 0 },
  storm: { cover: 1, heavy: 0.9, beam: 0, dim: 0.45, rain: 1, snow: 0, fog: 0.08, storm: 0.6 },
  snow: { cover: 0.85, heavy: 0.25, beam: 0.2, dim: 0.15, rain: 0, snow: 0.8, fog: 0.1, storm: 0 },
  fog: { cover: 0.5, heavy: 0.35, beam: 0.1, dim: 0.2, rain: 0, snow: 0, fog: 0.55, storm: 0 },
};

/** How often each kind comes up, out of the total (snow only in Dec–Feb, otherwise cloud). */
const ODDS: [Weather, number][] = [
  ['clear', 7],
  ['cloudy', 4],
  ['rain', 2],
  ['storm', 1],
  ['snow', 1],
  ['fog', 1],
];

export const WEATHER_SLOT_MS = 15 * 60_000;
const BLEND_MS = 90_000;
const LIGHTNING_SLOT_MS = 9_000;
const SUNRISE = 6;
const SUNSET = 18.5;
/** Hours over which night falls after sunset (and lifts before sunrise). */
const TWILIGHT = 1;
const SYNODIC_DAYS = 29.530588;
/** A new moon (2000-01-06 18:14 UTC), the usual reference for the lunar cycle. */
const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);

export type SkyState = {
  /** Local time in hours (0..24). */
  hour: number;
  sun: {
    up: boolean;
    /** 0 on the horizon, 1 at noon. */
    altitude: number;
    /** 0 rising on the left, 1 setting on the right. */
    across: number;
  };
  moon: {
    visible: boolean;
    altitude: number;
    across: number;
    /** Lit fraction: 0 new, 1 full. */
    lit: number;
    waxing: boolean;
  };
  /** 0 by day, 1 in full night. */
  nightfall: number;
  /** How bright the sky is, 0 (night) to 1 (midday), before weather. */
  daylight: number;
  weather: Weather;
  look: WeatherLook;
  /** Lightning, 0 (none) to 1 (the brightest flash). */
  flash: number;
  /** The office: how dark it is (0..1) and the sunbeam strength through the windows (0..1). */
  room: { dark: number; beam: number };
};

export type SkyOverride = { weather?: Weather; hour?: number };

/** A small integer hash (deterministic, well mixed) mapped to 0..1. */
export function hash01(n: number, salt = 0): number {
  let x = (Math.imul(n | 0, 0x9e3779b1) ^ Math.imul(salt + 0x632be5ab, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 0x1_0000_0000;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};

/** The weather for a quarter-hour slot (by its number since the epoch) in a given month (0..11). */
export function weatherOf(slot: number, month: number): Weather {
  const total = ODDS.reduce((n, [, w]) => n + w, 0);
  let pick = hash01(slot, 17) * total;
  for (const [kind, w] of ODDS) {
    pick -= w;
    if (pick < 0) {
      const winter = month === 11 || month === 0 || month === 1;
      return kind === 'snow' && !winter ? 'cloudy' : kind;
    }
  }
  return 'clear';
}

function blendLook(a: WeatherLook, b: WeatherLook, t: number): WeatherLook {
  const out = { ...a };
  for (const k of Object.keys(a) as (keyof WeatherLook)[]) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

/** Lightning at `ms`: each slot may strike once, at a hashed moment, in three quick flickers. */
function lightning(ms: number, chance: number): number {
  if (chance <= 0) return 0;
  const slot = Math.floor(ms / LIGHTNING_SLOT_MS);
  if (hash01(slot, 3) >= chance) return 0;
  const at = slot * LIGHTNING_SLOT_MS + hash01(slot, 5) * (LIGHTNING_SLOT_MS - 1000);
  const t = ms - at;
  if (t < 0 || t >= 450) return 0;
  return [1, 0.25, 0.7][Math.floor(t / 150)] ?? 0;
}

/** Sun, moon, darkness, weather and light at a moment, in the viewer's local time. */
export function skyAt(date: Date, override: SkyOverride = {}): SkyState {
  const ms = date.getTime();
  const hour = override.hour ?? date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;

  // The sun crosses the windows from sunrise to sunset.
  const dayT = (hour - SUNRISE) / (SUNSET - SUNRISE);
  const up = dayT > 0 && dayT < 1;
  const altitude = up ? Math.sin(Math.PI * dayT) : 0;
  const afterSunset = (hour - SUNSET + 24) % 24;
  const beforeSunrise = (SUNRISE - hour + 24) % 24;
  const nightfall = up ? 0 : smooth(Math.min(afterSunset, beforeSunrise) / TWILIGHT);
  // Twilight keeps some light in the sky either side of the day.
  const daylight = clamp01(Math.max(altitude * 1.15, (1 - nightfall) * 0.3));

  // The moon crosses the windows during the night; its phase follows the real lunar cycle.
  const age = ((((ms - NEW_MOON_MS) / 86_400_000) % SYNODIC_DAYS) + SYNODIC_DAYS) % SYNODIC_DAYS;
  const lit = (1 - Math.cos((2 * Math.PI * age) / SYNODIC_DAYS)) / 2;
  const nightLength = 24 - (SUNSET - SUNRISE);
  const nightT = afterSunset / nightLength;
  const moonAlt = nightT < 1 ? Math.sin(Math.PI * nightT) : 0;

  // Weather: one kind per quarter hour, blending into the next near the end of the slot.
  let weather: Weather;
  let look: WeatherLook;
  if (override.weather) {
    weather = override.weather;
    look = LOOK[weather];
  } else {
    const slot = Math.floor(ms / WEATHER_SLOT_MS);
    const month = date.getMonth();
    const now = weatherOf(slot, month);
    const next = weatherOf(slot + 1, month);
    const into = ms - slot * WEATHER_SLOT_MS - (WEATHER_SLOT_MS - BLEND_MS);
    const t = into > 0 ? smooth(into / BLEND_MS) : 0;
    weather = t < 0.5 ? now : next;
    look = blendLook(LOOK[now], LOOK[next], t);
  }

  const flash = lightning(ms, look.storm);
  const light = daylight * (1 - look.dim);
  return {
    hour,
    sun: { up, altitude, across: clamp01(dayT) },
    moon: {
      visible: nightfall > 0.3 && moonAlt > 0.05 && lit > 0.04,
      altitude: moonAlt,
      across: clamp01(nightT),
      lit,
      waxing: age < SYNODIC_DAYS / 2,
    },
    nightfall,
    daylight,
    weather,
    look,
    flash,
    room: {
      dark: clamp01(1 - light),
      beam: up ? smooth(altitude * 2) * look.beam : 0,
    },
  };
}

/** Read an override from the page address, e.g. `?weather=storm&hour=21.5` (for demos). */
export function overrideFrom(search: string): SkyOverride {
  const q = new URLSearchParams(search);
  const out: SkyOverride = {};
  const w = q.get('weather');
  if (w && (WEATHERS as string[]).includes(w)) out.weather = w as Weather;
  const h = Number(q.get('hour'));
  if (q.has('hour') && Number.isFinite(h) && h >= 0 && h < 24) out.hour = h;
  return out;
}
