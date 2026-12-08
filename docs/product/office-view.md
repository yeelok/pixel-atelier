# Office View — Concept & Ideas

_Status: Built (the brainstorm below is kept for reference; the decisions at the top and [ADR-0006](../adr/0006-office-renderer.md) describe the code) · Last updated: 2026-12-08 · Requirement: FR-021_

> **Decided 2026-12-03:**
> - Visual style: **top-down pixel art**, seen from slightly above, in the style of [pixtuoid](https://github.com/pixtuoid/pixtuoid): window wall with a city skyline, wooden desks, chibi characters with name tags (S3-Q39, replaces the earlier isometric 2.5D choice). Rendered with PixiJS ([ADR-0006](../adr/0006-office-renderer.md)).
> - **One shared floor** for all projects; folders colour-coded per project.
> - Roster: **fixed core team + temp hires**. The six core roles are always seated; temp engineers walk in when parallel work is allowed and leave when done (rare on Pro, NFR-009).
> - MVP polish: **full** — all of §2–§5.
> - Art: **our own original sprites**, stored as text pixel grids in `packages/office/src/sprites.ts` (S3-Q40). AI-generated sprites may replace them later (Q-007).

An animated top-down pixel-art "virtual office" in the dashboard (first imagined as 2.5D/3D). Each agent is an employee at a desk, and you can see at a glance who is doing what, where each job is, and what needs you.

## 1. Core metaphor: the pipeline is the office floor

The floor plan follows the pipeline, so a job physically moves through the office:

| Zone | Pipeline stage | Furniture / props |
|---|---|---|
| **Reception / Inbox** | New idea or ticket submitted | Front desk, tray of incoming folders |
| **Product corner** | Requirements & spec (FR-003) | Whiteboard with sticky notes, user-story cards |
| **Architecture room** | Architecture & planning (FR-004) | Glass room, big blueprint table, diagram on the wall |
| **Engineering pod** | Coding & tests (FR-005) | Row of desks with dual monitors |
| **QA lab** | Tests & CI (FR-006) | Bench with test tubes, a big green/red CI lamp |
| **Review desk** | AI code review (FR-006) | Desk with a magnifying glass and red pen |
| **Server room / Ops** | Deploy (FR-007) | Server racks with blinking LEDs, launch button |
| **Your office (corner)** | Approval gates (FR-008) | Your desk and an in-tray where gate documents land |

**The office fills the screen (S4-Q47–Q50).** The plan above is always the layout: the same rooms in the same order and places. The office picks a zoom (in half steps, at most 4× so big screens get more office rather than bigger people), then sizes the floor in whole tiles to fill the window at that zoom, stretching the rooms. It adjusts live when the window is resized (people go back to their desks, folders to their rooms):

| Screen | Example floor | What fills the space |
|---|---|---|
| 1920 × 1040 | 34 × 14 tiles at 3.5× | Rooms a little wider, a few staff desks, sofas where there is room |
| 2000 × 1006 (the base layout) | 41 × 16 at 3× | About 23 staff desks, a game corner and ping-pong in the hall, TVs in the break room and your office, an aquarium in reception |
| 3440 × 1380 (ultrawide) | 53 × 17 at 4× | About 50 staff desks, sofa corners either side of the lounge, a sofa in most rooms |
| Square windows, tablets | about 25 × 20 | Taller rooms with more rows of desks |
| Phones (narrower than 0.65 : 1) | 14 × 24 | The tall plan: the same rooms in two columns either side of a corridor |

Furniture keeps its place in its room: things by a wall stay against that wall, and things in the middle stay in the middle. Room edges land on whole tiles. Staff desks in a room sit on one grid, 2 tiles between columns and 1.5 between rows, lined up with the team's own desk; a room with space for fewer than three keeps the designed layout. Temp hires take the spare desks nearest their team's own desk; a staffer sitting there steps away until the temp leaves. Whatever floor is left gets a sofa (with seats people use on breaks), then shelves, filing cabinets, floor lamps and plants along the walls; the server room gets more racks. Doorways, the way in, the folder corner and the space around desks stay clear.

**Rest areas (S4-Q51).** The break room, reception, your office and the hall get things to do, each with a spot people wander to:

| Where | What it tries, in order |
|---|---|
| Break room | A game corner (TV and console, two beanbags on a rug), else a TV; arcade machines, a drinks machine, foosball |
| Reception | An aquarium, armchairs with a side table, a coat stand |
| Your office | A TV, armchairs, a trophy case and shelves (your desk keeps to the left wall) |
| Hall, either side of the lounge | A game corner, ping-pong, arcade machines, foosball, a drinks machine, an aquarium, then sofa corners |

What fits depends on the window. At 2000 × 1006 the hall gets a game corner and ping-pong, the break room and your office a TV, your office armchairs, and reception an aquarium; an ultrawide gets nearly everything. Every TV plays a short looping game (a runner hops a slime and grabs a star as the hills scroll); TVs are at different points in the loop, and show a still frame with reduced motion.

**A steady layout (S4-Q52).** The layout at 2000 × 1006 is the base. A smaller window shows only the base objects that still fit; a bigger one shows the base plus more. So shrinking the window only ever takes things away and growing it only ever adds them: nothing pops in while you shrink or vanishes while you grow. Rooms never get smaller as the window grows, things keep to their wall (or the middle of the room, or their share of the hall), and staff desks keep who sits at them. A smaller window can look emptier than before, since each object must fit at that size and every bigger one. A window change that crosses a zoom step (people drawn bigger or smaller) can still change the floor size the other way.

If the orchestrator can't be reached, the floor says so, and the named team is missing until it is back; the page keeps retrying and the team walks in by itself once it reconnects (S4-Q53).

Background staff are scenery, not agents. They have no name tag, no monitor glow on their desk (S4-Q54), can't be selected, and never count in the status bar. They work and take breaks on their own seeded rhythm, wandering to the same coffee, sofas and windows as the agents.

**Jobs as objects:** each job is a coloured **folder/ticket card**, one colour per project. When a stage hands off, an agent walks the folder to the next zone. Approval gates appear as a folder landing on *your* desk with a glow and a badge (FR-019).

## 2. Agents as employees

- **One avatar per agent role** (Product Manager, Architect, Engineer, QA, Reviewer, DevOps), with a name tag and a role-coloured shirt or lanyard.
- **Status light above the head**:
  - 🟢 working
  - 🟡 thinking / waiting on a tool
  - 🔵 waiting for you
  - 🔴 stuck (FR-018)
  - ⚪ idle
- **Speech/thought bubble** shows the current action, taken live from agent events:
  - "Editing `src/app/page.tsx`"
  - "Running 42 tests…"
  - "Reading spec"
- **Desk monitor shows real content**: a scrolling miniature of the agent's live terminal or diff. Zoom in and it becomes readable.
- **Body language for state:**
  - typing → working
  - leaning back, hand on chin → thinking
  - head in hands, papers scattered → stuck after repeated failures
  - walking to the QA lab → tests running
  - high-five or confetti → CI green / deployed

- **Idle life (S4-Q41–Q43):** idle agents doze at their desk, then now and then get up and walk, around partitions and through doorways, to:
  - the coffee machine (they bring a steaming mug back), the fridge, the water cooler;
  - the sofa, the lounge chairs, a window or a bookshelf.

  Two agents at the same spot chat in bubbles. When work arrives they walk back to the desk briskly, a little faster than they went out, never at a run (S4-Q53). People on a sofa, armchair or beanbag are drawn in front of it. Each agent's habits come from its id, so every screen shows the same office. How pixtuoid does this is in [the research note](../research/2026-12-03-pixtuoid-office-behaviour.md).

## 3. Making the Pro-plan limits visible (NFR-009)

With Pro, usually **one agent works at a time**, so the office shows that honestly instead of pretending everyone is busy:

- **One "power desk" lamp / shared brain**: only the active agent's desk is lit; the others are idle, reading, or in a queue.
- **Wall clock = usage window**: when a usage limit hits, agents go to the **coffee/break room**. A countdown on the wall clock shows when the window resets and work resumes automatically.
- **Usage meter on the wall TV**: how much of the current window is used, a time estimate, and the queue length.
- **Queue as a line at reception**: folders stacked in the in-tray, in order.

## 4. Interaction

- **The office is the home page (FR-023)**, full screen with no header bar. A bottom bar, like a game HUD:
  - Left: live status (working, idle, waiting at gates, queue, usage or break countdown, spend).
  - Middle: a ticker of the latest message; click it for the full log.
  - Right: buttons with one-key shortcuts that open panels over the floor: **N** new run, **R** runs, **I** inbox, **A** deployed apps, **T** team, **G** message log, **?** help, **M** sound, **F** fit.
  - Runs and gate reviews open in a drawer over the office (`/?run=…`), so the floor keeps moving behind them. The plain list dashboard is at `/dashboard`.

- **Click an agent or desk** → side panel with:
  - the live log stream
  - current task and files touched
  - test results
  - buttons: pause / resume / stop / give instruction
- **Click a folder** → the job's timeline: stages done, time spent, artifacts (spec, ADRs, diff, preview URL).
- **Click your desk's glowing folder** → opens the gate view (FR-012–FR-015) to approve or reject.
- **Camera:** fixed and top-down, always showing the whole floor fitted to the screen. There is no pan, zoom, follow mode or room jump; swiping and pinching over the office do nothing (S4-Q60, which replaced the earlier pan/zoom, follow and quick-jump controls).
- **Time-lapse replay:** replay a finished run at 10× and watch the folder travel through the office. Fun, and good for debugging.
- **Toggle to a plain 2D list/kanban view** for when you just want facts (accessibility, low-power devices).

## 5. Ambient polish (nice-to-have)

- Day/night lighting that follows real time; the office is dim at night while agents keep working.
- **Weather and light (S4-Q55, built).** The window wall shows the sun and moon (real phase) crossing the sky, stars at night, drifting clouds and the city in front. The weather is clear, cloudy, rain, storm (with lightning that also flashes the room), snow (December to February only) or fog: picked from the time so every screen agrees, changing every 15 minutes with a 90 s blend, clear most often. Rain and snow show as marks on the glass. Sunbeams fall through each pane onto the floor, leaning with the sun and warmer when it is low; heavy weather dims the office; floor lamps glow at night. Add `?weather=storm&hour=21` (any of the six kinds, any hour 0–24) to the address to force a sky. Reduced motion keeps the clouds, rain and snow still and skips lightning. How pixtuoid does it: [research note](../research/2026-12-04-pixtuoid-sky-and-weather.md).
- Idle animations: watering plants, getting coffee, chatting at the whiteboard.
- Optional ambient sound: keyboard clicks, a soft chime when a gate is ready.
- A wall "Wall of fame" listing shipped apps with their preview links.
- Projects as **floors**: an elevator switches between project floors, or one shared floor with colour-coded folders.
- Light personalization: rename agents, choose avatars, decorate your office.

## 6. Technical approach (initial thoughts — to confirm in an ADR)

| Option | Look | Effort | Notes |
|---|---|---|---|
| **React Three Fiber (Three.js) + drei, orthographic isometric camera, low-poly models** | True 3D, rotatable, smooth lighting | Medium–High | Fits the Next.js/TS stack. Free low-poly office packs (e.g. Kenney, Quaternius, CC0) |
| **PixiJS isometric 2.5D sprites** | Pixel-art / flat isometric "sim game" look | Medium | Lighter on low-end devices; fixed angle, no rotation |
| **Spline / pre-built 3D scene + state overlay** | Very polished quickly | Low–Medium | Less control; a runtime dependency on an external tool |

**Key architectural point:** the office is just a **renderer of the orchestrator's event stream**:

- The backend emits structured events over SSE (the full list is in [architecture overview §5](../architecture/overview.md#5-event-model-fr-022)), for example:
  - `agent.status_changed`
  - `agent.tool_used`
  - `run.stage_changed`
  - `gate.opened`
  - `usage.limit_hit`
- The 3D scene, the 2D list view and the notifications all subscribe to the same events.
- The office stays decoupled from the pipeline logic and testable on its own (feed it recorded events).

Using Claude Code CLI `stream-json` output (ADR-0002) gives the tool-use events needed for live bubbles and monitors.

## 7. Decisions

All open choices are decided (see top of file). Remaining question: whether an image tool should replace the hand-made sprites (Q-007).

## 8. Suggested build order (all in MVP, delivered in slices)

1. **Static floor + event feed**: tile map with zones, desks, core team idle; office driven by recorded events (FR-022).
2. **Live agents**: status lights, speech bubbles, desk monitors, folders moving between zones, your gate desk, click-to-inspect panel.
3. **Pro-limit story**: break room, wall-clock countdown, usage meter TV, queue at reception.
4. **Temp hires**: walk-in/walk-out animations when concurrency > 1.
5. **Polish**: day/night lighting, idle animations, ambient sound (off by default), time-lapse replay, wall of fame.
6. **2D list/kanban toggle**: always available as a fallback.

## 9. AI-generated sprite pipeline (notes)

> Not in use. These notes are for when an image tool is picked (Q-007). Today all art is drawn in code in `packages/office/src/sprites.ts`, and `assets/sprites/` is empty, reserved for generated sprites.

- Fix a **style guide first**:
  - one palette (e.g. 32 colours)
  - one tile size (the office uses 16×16 floor tiles and 20×24 characters, scaled up pixel for pixel)
  - consistent light direction
- Generate base sprites, then **clean up and quantize** to the palette. Sprite sheets need consistent frames:
  - walk: 4 directions × 4 frames
  - type, think, stuck, celebrate, coffee
- Commit sprites with a manifest (`sprites.json`: name, frames, anchor) so the renderer is art-agnostic and art can be regenerated or replaced.
- Use placeholder coloured blocks until the art is ready, so the art never blocks development.
