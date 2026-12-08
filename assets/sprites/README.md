# assets/sprites

**Empty on purpose.** This folder is reserved for generated sprite images and a `sprites.json` manifest ([office-view.md §9](../../docs/product/office-view.md#9-ai-generated-sprite-pipeline-notes)), if an image tool is chosen for them (open question Q-007).

Today the office uses no image files. All of its art is original and stored as text pixel grids and drawing code in [`packages/office/src/sprites.ts`](../../packages/office/src/sprites.ts) (S3-Q40, [ADR-0006](../../docs/adr/0006-office-renderer.md)). To change a sprite, edit it there.
