# packages/office

The pixel-art 2.5D office view (FR-021), driven only by API snapshots and the event stream (FR-022). See [ADR-0006](../../docs/adr/0006-office-renderer.md).

- `@pixel-atelier/office` is pure and needs no DOM:
  - `fromSnapshot(snapshot, prev?)` builds the office from REST data.
  - `applyEvent(state, event)` applies one live event.
  - `layout.ts` holds the rooms, desks and the isometric projection.
  - `replaySchedule` / `playReplay` play a finished run back as a time-lapse.
- `@pixel-atelier/office/renderer` is the PixiJS 8 `OfficeRenderer`:
  - `create(el, { onSelect, onAgentGone, reducedMotion })`.
  - Then `update(state)`, `select`, `follow`, `focusZone`, `fit` and `destroy`.
  - Load it with a dynamic `import()` in the browser only.

The art is placeholder geometry until the sprite tool is decided (Q-007).

```bash
pnpm --filter @pixel-atelier/office test
```
