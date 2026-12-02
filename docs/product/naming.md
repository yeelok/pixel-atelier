# Project Naming

_Status: **Decided** · Last updated: 2026-12-03 · Decision: Q-010_

## Decision: **PixelAtelier**

- **Meaning:** *atelier* is a craftsperson's workshop, and *pixel* is the pixel-art office where the agent "artisans" work. It also says the software is crafted, not just mass-produced.
- **Display name:** PixelAtelier · **Repo:** `pixel-atelier` (private, GitHub) · **Package scope:** `@pixel-atelier/*` · **Docker images:** `pixel-atelier-web`, `pixel-atelier-orchestrator`, `pixel-atelier-runner`
- **Clash check (2026-12-03):** a web search found no existing software with this exact name. Similar names exist in pixel-art editors (Pixelorama, PixiEditor). Fine for a private tool.

## Original shortlist (for the record)

The name should fit the concept: an AI-run software factory, shown as a **pixel-art office** where agents work as employees and keep working while you're away (or wait out usage windows).

### Shortlist

| Name | Repo slug | Why it fits | Watch-outs |
|---|---|---|---|
| **Nightshift** ⭐ | `nightshift` | Agents keep building while you sleep. Ties into the day/night lighting and the "on break until the usage window resets" story. | Common word, so check GitHub/npm clashes |
| **Pixel Foundry** ⭐ | `pixel-foundry` | Foundry = factory. Pixel = the pixel-art office. Descriptive and visual. | Some games/art tools use similar names |
| **Bitworks** ⭐ | `bitworks` | "-works" is classic factory naming (steelworks, ironworks) and it's short. | Generic; several small companies use it |
| **Overtime** | `overtime` | Playful: the staff never clock out. | Sports-brand association |
| **Pixel & Co.** | `pixel-and-co` | Sounds like a tiny company. Matches "employees at desks" and your corner office. | `&` is awkward in code; use `pixelco` |
| **Atelier** | `atelier` | A craftsperson's workshop: careful, crafted software. | Less obviously "software" |
| **Shipyard** | `shipyard` | It ships software. The pipeline is a slipway. | Existing DevOps product with this name |
| **Tiny Office** | `tiny-office` | Says exactly what the dashboard shows, with a cozy-game feel. | Very literal |

⭐ = recommended top 3

## Naming conventions

- **Repo:** `github.com/<you>/pixel-atelier` (private).
- **Package scope:** `@pixel-atelier/events`, `@pixel-atelier/office`, `@pixel-atelier/runtime`, `@pixel-atelier/git`…
- **Docker images:** `pixel-atelier-runner`, `pixel-atelier-orchestrator`, `pixel-atelier-web`.
- **Code identifiers:** `PixelAtelier` (PascalCase), `pixel-atelier` (kebab-case), `PIXEL_ATELIER_*` (env vars).
- **URLs:** no hostnames. Dashboard at `http://<vm-ip>:3000`, previews/apps at random ports (NFR-012).
