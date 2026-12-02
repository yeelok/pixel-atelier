# Open Questions

| ID | Question | Raised | Status | Resolution |
|---|---|---|---|---|
| Q-001 | All four app types requested for MVP. Which one should be built & proven first? | 2026-12-02 | Closed | Full-stack web apps (S1-Q9, FR-011) |
| Q-002 | Confirm subscription auth for headless Claude Code / Agent SDK on a home server fits plan terms and usage limits for a personal tool; fallback to API key if not | 2026-12-02 | Closed | Feasible via unmodified Claude Code CLI + own OAuth token; API-key fallback. See [research](../research/2026-12-03-claude-subscription-auth.md), ADR-0002 (accepted) |
| Q-003 | With 'unlimited until green', what backstop applies when an agent is stuck (e.g. same failure N times, no progress, usage limit hit) — pause and notify? | 2026-12-02 | Closed | Pause + notify (S1-Q18, FR-018) |
| Q-004 | Confirm meaning of "MVP done = defined in the task requirement": per-run done = that spec's acceptance criteria (FR-020), factory MVP done = scope in requirements.md §1? | 2026-12-02 | Closed | Confirmed by owner 2026-12-02 (FR-020, §1) |
| Q-005 | Which Claude plan does the owner have (Pro / Max / Ultra)? Affects usage headroom and whether monthly API credits exist for the fallback | 2026-12-03 | Closed | **Pro** — no monthly API credits; tight limits (NFR-009) |
| Q-006 | Office view: visual style (low-poly 3D / pixel-art 2.5D / toy-like 3D), single floor vs floor-per-project, fixed vs dynamic agent roster, MVP polish level | 2026-12-03 | Closed | Pixel-art 2.5D, shared floor, fixed + temp hires, full polish, AI sprites (S2-Q23–Q27) |
| Q-007 | Which image tool generates the pixel-art sprites? Claude doesn't generate images, so this needs a separate tool (one-off art creation, outside the agent runtime) | 2026-12-03 | Open | Not blocking: the office uses original sprites drawn as text pixel grids (S3-Q40). Generated art would replace them later |
| Q-008 | Home server hardware: CPU architecture (x86-64 / ARM64), RAM, disk, NAS model — does it run Docker? | 2026-12-03 | Closed | Dedicated VM on Proxmox; Ryzen 9 9955HX (x86-64), 96 GB host RAM (S2-Q32) |
| Q-009 | Is the homelab "NginxReverseProxy" **Nginx Proxy Manager** (has an API, so the factory can add hosts automatically) or plain nginx config files? | 2026-12-03 | Closed | Not needed: no proxy entries, direct random ports (S2-Q34) |
| Q-010 | Pick the project name (shortlist in docs/product/naming.md) | 2026-12-03 | Closed | **PixelAtelier** (S2-Q35) |
| Q-011 | Git service auth for generated apps: GitHub fine-grained PAT vs GitHub App; which account/org the repos go under; private by default? | 2026-12-03 | Closed | SSH keys per git service on the VM, set up by owner; no GitHub App (S2-Q36). API part → Q-012 |
| Q-012 | SSH can clone/push but can't create repos or open/merge PRs. Use an API token (e.g. GitHub fine-grained PAT) for those, or skip PRs (merge locally, push to main after the release gate) and create repos by hand? | 2026-12-03 | Closed | GitHub token (owner-created) for repo creation and PR open/merge via API; SSH for git transport (S2-Q38, NFR-014) |
| Q-013 | Product vision: what are the goals, non-goals and success metrics for PixelAtelier? (`docs/product/vision.md` still has these as TBD) | 2026-12-03 | Open | |
