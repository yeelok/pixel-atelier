# How pixtuoid's office people move (research for S4-Q41–Q45)

- Date: 2026-12-03
- Asked by: the owner, "please checkout pixtuoid code to see how they do" (discovery log Session 4)
- Source: [pixtuoid/pixtuoid](https://github.com/pixtuoid/pixtuoid) (MIT), a shallow clone read as reference only. Nothing was built or run, and no code or art was copied.
- Used by: FR-021, FR-023, [ADR-0006](../adr/0006-office-renderer.md)

Paths below are relative to `crates/pixtuoid-scene/src` unless noted.

## Characters
- **Size:** people are 8×12 pixels at 1× (`layout/mod.rs`), with hand-drawn 4× versions. They are chibi, with the head about half the height (`sprites/default/standing.sprite`). Desks are 14×9.
  - Ours are 20×24 next to 24×14 desks: the same chibi build, bigger relative to the room, as the owner asked.
- **Art format:** sprites are text frames of palette keys (`sprite/format.rs`, `pack.toml`).
  - Hair, skin, shirt and trousers are recoloured per agent from palette keys.
  - Figures are placed by their feet.
  - Ours already worked this way (ADR-0006); the new parts are drawn as head, torso and legs so poses can be mixed.
- **Poses** (`pack.toml`, `sim/mod.rs`):
  - Typing: two frames.
  - Walking: eight frames, advanced by distance walked (24 px per cycle) rather than time.
  - Holding coffee, seated, two sleeping variants.
  - Idle at the desk means sleeping with a rising "z". Waiting for the user shows "?".
  - Breathing is a 1-pixel bob on a 4.5 s cycle (`sim/anchors.rs`). There is no blink.

## Movement
- **States:** agents wander only when idle. Busy agents stay at the desk. A newly busy agent "snaps back" fast if it is away (`pose/pure.rs`, `walk/mod.rs`).
- **Idle cycle:**
  1. Sit for 15–30 s.
  2. Then take a trip, with a per-agent chance of about 25–60%.
  3. The trip goes to a named waypoint, or on an aimless walk to a weighted zone.
- **Stay times** depend on the waypoint (`layout/decor.rs`): couches and chairs 20–40 s, the pantry 10–18 s, vending machines 4–8 s.
  - Most spots hold one person, claimed while used.
  - A pantry trip returns with coffee, which steams on the desk for a while.
- **Routes:** A* on 4-pixel cells with eight directions (`pathfind/mod.rs`).
  - Corridor cells cost less, so walkers use the hallway.
  - Corners are pruned, and routes avoid furniture footprints.
- **Speeds:** wander about 25 px/s, commute about 36 px/s, snap-back about 65 px/s, scaled per agent (`physics.rs`).
- **Facing:** walkers face front or back only; back when moving mostly upward.
- **Chat** (`chitchat.rs`): two or more agents at a spot take turns saying short lines in bubbles, four turns of 1.5 s.
- **Determinism:** everything per agent (speed, timing, looks) is seeded from its id.

## Status UI
- **Footer** (`footer.rs`, `crates/pixtuoid/src/panels/widgets/footer.rs`):
  - Left: counts by state and the most-used tools.
  - Right: key hints (`[?]help`, `[p]ause`, …).
  - It shrinks in tiers as the window narrows, and a warning replaces everything when an agent needs the user.
- **Agents popup** (`panels/widgets/dashboard.rs`) and a top-left sign with counts (`neon_sign.rs`).

## What we took, in our own code
- `packages/office/src/nav.ts`:
  - A* on 4-pixel cells, hall discount, no corner-cutting, line-of-sight straightening.
  - Blocked cells come from the same partition and furniture data the floor is drawn from.
- `packages/office/src/behavior.ts` (`Crowd`), seeded per agent id:
  - Idle trips to claimed spots with our own spots, weights and stay times.
  - Coffee that steams on the desk, chat turns with our own lines, and a fast walk back when work arrives.
  - Temps walking in and out, and break-time spots.
- `sprites.ts`: our own 20×24 people with a four-frame distance-stepped walk, typing, blink, breathing, doze, think, raised hand, cheer and coffee.
- The web home page's bottom bar:
  - Status counts and a message ticker on the left, panel buttons with one-key shortcuts on the right.
  - It wraps on narrow screens.
