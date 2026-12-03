# packages/office

The top-down pixel-art office view (FR-021), driven only by API snapshots and the event stream (FR-022). See [ADR-0006](../../docs/adr/0006-office-renderer.md).

- `@pixel-atelier/office` is pure and needs no DOM:
  - `fromSnapshot(snapshot, prev?)` builds the office from REST data.
  - `applyEvent(state, event)` applies one live event.
  - `layout.ts` holds the rooms, desks and the top-down projection (16 px tiles), and the floor plans `planFor` picks by screen shape: the standard plan with its rooms stretched to fill the window (aligned staff desks in the team rooms, sofas, games and decor on spare floor, from one list of slots per room so a bigger window only ever adds things), or the tall plan for phones. `samplePlans()` is the sample the tests run on.
  - `sprites.ts` holds all the art as data:
    - characters, furniture and folders as text pixel grids;
    - procedural floors and the window wall;
    - a 3×5 pixel font for name tags, bubbles and the TV.
  - `nav.ts` turns the floor plan into a 4-pixel walk grid and finds A* routes through doorways.
  - `behavior.ts` (`Crowd`) decides what each person is doing: typing, dozing, wandering to a spot, chatting, fetching coffee, hurrying back. Seeded by agent id.
  - `replaySchedule` / `playReplay` play a finished run back as a time-lapse.
- `@pixel-atelier/office/renderer` is the PixiJS 8 `OfficeRenderer`:
  - `create(el, { onSelect, onAgentGone, reducedMotion })`.
  - Then `update(state)`, `select`, `follow`, `focusZone`, `fit` and `destroy`.
  - It turns bitmaps into textures and scales the scene up with nearest-neighbour sampling.
  - Load it with a dynamic `import()` in the browser only.

The look follows [pixtuoid](https://github.com/pixtuoid/pixtuoid) (owner's choice, S3-Q39), but every sprite here is original. To change a sprite, edit its grid in `sprites.ts`: each character is one pixel and `.` is transparent. Upper-case recolour letters (`H` hair, `S` skin, `T` shirt, `P` trousers, `F` folder) are filled per agent or project.

```bash
pnpm --filter @pixel-atelier/office test
```
