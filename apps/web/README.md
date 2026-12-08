# apps/web

The Next.js dashboard (FR-009), with the pixel-art office as its home page (FR-021, FR-023).

| Route        | Page                                                                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`          | The office, full screen. A bottom bar opens every feature as a panel (new run, projects and their apps, runs, inbox, team, activity log, settings, help) and runs open in a drawer |
| `/dashboard` | The same features as a list view                                                                                                                                                   |
| `/runs/[id]` | One run: stages, gates with comments, diff, preview, evidence and report                                                                                                           |
| `/office`    | Redirects to `/`                                                                                                                                                                   |
| `/api/*`     | Proxy to the orchestrator (`ORCHESTRATOR_URL`, default `http://localhost:4000`), SSE included, so the browser sees one origin                                                      |

The office canvas comes from [`@pixel-atelier/office`](../../packages/office/README.md), loaded in the browser only. Live updates come from the orchestrator's event stream (`lib/use-events.ts`).

```bash
pnpm --filter @pixel-atelier/web dev     # http://localhost:3000
```
