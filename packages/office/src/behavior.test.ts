import { describe, expect, it } from 'vitest';

import { Crowd, type AgentInput } from './behavior.js';
import { DOOR, SPOTS, deskOf } from './layout.js';

const seat = deskOf('engineer');

function run(crowd: Crowd, seconds: number, agents: AgentInput[], each?: () => void) {
  for (let t = 0; t < seconds; t += 0.05) {
    crowd.step(0.05, agents);
    each?.();
  }
}

describe('Crowd', () => {
  it('keeps a working agent typing at its desk', () => {
    const c = new Crowd();
    c.add('engineer', seat);
    const frames = new Set<number>();
    run(c, 60, [{ id: 'engineer', status: 'working', location: 'desk' }], () => {
      const m = c.look('engineer');
      expect(m?.atDesk).toBe(true);
      expect(m?.pose).toBe('type');
      frames.add(m?.frame ?? -1);
    });
    expect(frames.size).toBe(4);
  });

  it('lets an idle agent wander off and come back', () => {
    const c = new Crowd();
    c.add('engineer', seat);
    const seen = new Set<string>();
    let away = false;
    let back = false;
    run(c, 300, [{ id: 'engineer', status: 'idle', location: 'desk' }], () => {
      const m = c.look('engineer');
      if (!m) return;
      seen.add(m.pose);
      if (!m.atDesk) away = true;
      else if (away) back = true;
    });
    expect(away).toBe(true);
    expect(back).toBe(true);
    expect(seen.has('walk')).toBe(true);
    expect(seen.has('sleep')).toBe(true);
  });

  it('hurries back to the desk when work arrives', () => {
    const c = new Crowd();
    c.add('engineer', seat);
    const idle: AgentInput[] = [{ id: 'engineer', status: 'idle', location: 'desk' }];
    // Wait until it is out at a spot.
    for (let i = 0; i < 20000 && c.spotOf('engineer') === null; i++) c.step(0.05, idle);
    expect(c.spotOf('engineer')).not.toBeNull();
    run(c, 1, idle);
    const working: AgentInput[] = [{ id: 'engineer', status: 'working', location: 'desk' }];
    c.step(0.05, working);
    expect(c.spotOf('engineer')).toBeNull();
    run(c, 30, working);
    const m = c.look('engineer');
    expect(m?.atDesk).toBe(true);
    expect(m?.pose).toBe('type');
  });

  it('never puts two people on one spot, and they chat when together', () => {
    const c = new Crowd();
    const ids = ['pm', 'architect', 'engineer', 'qa', 'reviewer', 'devops'] as const;
    for (const id of ids) c.add(id, deskOf(id));
    const idle = ids.map((id) => ({ id, status: 'idle' as const, location: 'desk' as const }));
    const lines = new Set<string>();
    run(c, 600, idle, () => {
      const spots = ids.map((id) => c.spotOf(id)).filter((s) => s !== null);
      expect(new Set(spots).size).toBe(spots.length);
      for (const id of ids) {
        const t = c.look(id)?.talk;
        if (t) lines.add(t);
      }
    });
    expect(lines.size).toBeGreaterThan(0);
  });

  it('walks temps in from the door and out again', () => {
    const c = new Crowd();
    const tempSeat = deskOf('engineer', 1);
    c.add('temp-1', tempSeat, DOOR);
    run(c, 20, [{ id: 'temp-1', status: 'working', location: 'desk' }]);
    expect(c.look('temp-1')?.atDesk).toBe(true);
    run(c, 20, [{ id: 'temp-1', status: 'idle', location: 'leaving' }]);
    expect(c.look('temp-1')?.gone).toBe(true);
  });

  it('heads for the sofa and lounge on a usage break', () => {
    const c = new Crowd();
    c.add('pm', deskOf('pm'));
    run(c, 30, [{ id: 'pm', status: 'on_break', location: 'break' }]);
    const spot = SPOTS.find((s) => s.id === c.spotOf('pm'));
    expect(spot?.breakSpot).toBe(true);
    expect(c.look('pm')?.walking).toBe(false);
  });

  it('is the same on every screen', () => {
    const trace = () => {
      const c = new Crowd();
      c.add('qa', deskOf('qa'));
      const out: string[] = [];
      run(c, 120, [{ id: 'qa', status: 'idle', location: 'desk' }], () => {
        const m = c.look('qa');
        out.push(`${m?.pos.x.toFixed(3) ?? ''},${m?.pos.y.toFixed(3) ?? ''}`);
      });
      return out.join(';');
    };
    expect(trace()).toBe(trace());
  });
});
