# 0006. Office renderer: PixiJS without `@pixi/react`, state as a pure reducer, art as data

- Status: Proposed (made during the overnight build, 2026-12-03; needs owner review)
- Date: 2026-12-03
- Related: ADR-0003 (amends its office-view row), FR-021, FR-022, FR-023, Q-007, [office view concept](../product/office-view.md)
- Revised: 2026-12-03, top-down look and original sprites after owner feedback (S3-Q39–Q40)
- Revised: 2026-12-03, bigger animated people, idle wandering and the office as the home page (S4-Q41–Q45)

## Context
ADR-0003 picked PixiJS v8 via `@pixi/react` for the office view. Building it showed that almost everything on screen is driven by a stream of events, not by React props. Agents walk between desks, bubbles fade out, the clock ticks and folders glide between rooms. These are per-frame animations, which React's reconciler doesn't help with. The office also has to be testable and replayable from recorded events (FR-022, time-lapse replay) without a browser.

## Options considered
1. **`@pixi/react`** (ADR-0003). Declarative scene in JSX. Cons: it adds a dependency that must track both React 19 and Pixi 8. Animations still need imperative tickers. A re-render per event would rebuild props for the whole scene.
2. **PixiJS used directly behind a small imperative class**, with React owning only the panels and controls around the canvas. Chosen.

## Decision
- `packages/office` has two parts:
  - **State** (`state.ts`, `layout.ts`, `replay.ts`): pure functions that build an `OfficeState` from API snapshots and apply each `FactoryEvent`. No DOM and no Pixi, so they are unit-tested with recorded events, and replay is just feeding old events through the same reducer.
  - **Renderer** (`@pixel-atelier/office/renderer`): an `OfficeRenderer` class that takes the latest state through `update(state)`, diffs it against what is on screen and animates the change. It uses plain PixiJS 8.
- The web app lazy-loads the renderer, so Pixi stays out of the dashboard bundle and is never loaded during server rendering. Side panel, replay, sound and the 2D list view are React. The camera is fixed: the renderer always fits the whole floor to the screen and takes no pan or zoom input (S4-Q60; it had pan, zoom, follow and room jumps before).
- **Look:** top-down pixel art seen from slightly above, in the style of pixtuoid, as the owner asked (S3-Q39). This replaces the first isometric placeholder. The window wall runs along the top, with the sky and city lights following the real time of day. Since S4-Q55 the sky is a pure model of the time (`sky.ts`: sun, moon phase, darkness and a hashed 15-minute weather), drawn as layers behind the window frame (sky, clouds, city, glass weather), with sunbeams and lamp pools in the room ([research note](../research/2026-12-04-pixtuoid-sky-and-weather.md)).
- **Art as data** (`sprites.ts`): every sprite is a `Bitmap` built from a text pixel grid (characters, small props) or a few drawing primitives (desks, shelves, floors, the wall).
  - It is all original art; pixtuoid's sprites were not used (S3-Q40).
  - Recolour letters give each agent a hair, skin and trouser look from its id, and each project its folder colour.
  - A 3×5 pixel font draws name tags, bubbles and the TV, so text stays crisp when scaled.
  - The art is unit-tested and needs no DOM. Generated art (Q-007) can replace any single sprite later.
- The scene is built in art pixels (16 px tiles) and scaled up with nearest-neighbour sampling, at whole-number scales where the screen allows.
- **People move by a pure behaviour model**, not by the renderer:
  - `nav.ts` builds a 4-pixel walk grid from the same partition and furniture data the floor is drawn from, and finds A* routes through doorways.
  - `behavior.ts` (`Crowd`) decides, per agent and seeded by its id, whether it types, dozes, wanders to a spot, chats, fetches coffee or hurries back. The state module still only says desk, break or door.
  - Both are unit-tested without a browser. The renderer asks the crowd where each person is and which frame to draw.
  - With reduced motion, idle agents stay at their desks.
  - The approach follows a read of pixtuoid's source ([research note](../research/2026-12-03-pixtuoid-office-behaviour.md)), re-implemented in our own code.
- **Floor plans are data (S4-Q47–Q52).** `layout.ts` defines each room's size and contents once, in room coordinates, and a `Plan` only places the rooms, the entrance, the lounge and the wall hangings. `zoomFor` picks the zoom the standard plan fits at (half steps, at most 4×) and `planFor` sizes the floor in whole tiles to fill the screen at that zoom; `standardAt(w, h)` builds and caches the standard plan **stretched** to that size (`stretch`). Each axis is split at the room edges into gaps, and each extra tile goes to the gap furthest behind its rounded share (`axisOf`), so gaps, and rooms, never shrink as the floor grows, and on the base floor (41 × 16, a 2000 × 1006 window) every gap is exactly its share. Room furniture is anchored to the nearest wall or the centre and moves with it. Phones get the tall plan. When the plan changes the renderer rebuilds the scene, the walk grid and the crowd. Background staff join the same `Crowd` as agents but are drawn without tags and are not selectable; a staffer whose desk a temp takes is hidden until the temp leaves. (An earlier version grew open-office annexes beside the plan; the owner preferred the desks inside the rooms, S4-Q49.)
- **A stretched plan only ever gains things (S4-Q52).** Staff desks, feature groups (`featureGroup`: furniture, its spots, and floor reserved in front; S4-Q51), sofas and wall decor are **slots**: each is pinned to a wall or the middle of its room (or, in the hall, to its share of the floor) as a linear function of the gap widths (`Lin`), and comes from one fixed list per room, made once on first use (`growth`). The list starts with the base layout, made the old greedy way on the base floor (desks on a grid through the team's desk, then features, sofas and wall lines, clear of doorways, the folder corner, spots and corridors), then adds whatever else fits on a lattice of floors from 24 × 14 to 64 × 30, smallest first. A slot shows on a floor when it fits there **and on every bigger floor**: inside its room and clear of the room's fixed things and of every earlier slot in its list, checked over the range each distance can take as the gaps grow (`spread`, `mayHit`). An earlier slot only counts on floors that could show it (`leastFloor`). Every term only gets truer as the floor grows, so what shows on a floor shows on every bigger one; a test walks every floor size and checks that growing by one tile never removes anything. Each room's desk grid runs through the middle or one tile off it, whichever fits more desks on common screens (`deskColumn`); staff ids come from the grid cell, and who is at a desk from a hash of its id. Plain-number checks on the current floor (`Dresser.blocked`) keep the one-time build to about 0.1–0.2 s.
- **TVs play a game.** `gameScreen(frame)` draws 16 frames of a small side-scroller in the TV's 22 × 11 screen; the renderer lays a screen sprite over every TV and steps it at 8 fps from `tick`, each TV at its own point in the loop (a still frame with reduced motion). A TV plays only while someone is at one of its `players` spots (`Crowd.using`: arrived, not just heading there); otherwise it shows `screenOff` (S4-Q61).
- **The office is the home page (FR-023).** Panels and the run drawer are React over the canvas, kept in the URL (`?panel=`, `?run=`). The run drawer reuses the run page component.
- Decorative layers (floor, night tint, LEDs, desks) set `eventMode = 'none'`. The stage is interactive (it was for panning before S4-Q60, and still takes clicks), and Pixi passes that mode down, so an overlay would otherwise swallow clicks on agents and folders.

## Consequences
- One fewer dependency, and no coupling to the `@pixi/react` release cycle.
- Scene code is imperative and lives in one class (`renderer.ts`). It is not unit-tested, so it is checked in the browser and by the Playwright e2e test instead.
- Ambient sound is off by default and remembered per browser, as the concept doc asks.
