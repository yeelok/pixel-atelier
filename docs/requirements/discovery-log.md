# Discovery Log

Chronological record of requirement-gathering sessions. Newest at the bottom.

---

## 2026-12-02 — Session 1 (Rounds 1–2)

| # | Question | Answer |
|---|---|---|
| 1 | What does the factory primarily produce? | **Both** — full apps from an idea (greenfield) *and* features/PRs on existing repos |
| 2 | Who is it for? | **Just me** — single-user personal tool |
| 3 | Human involvement? | **Human gates at key stages** — AI works, human approves spec, design, merge/deploy |
| 4 | MVP lifecycle stages? | **All four**: Requirements & spec · Architecture & planning · Coding & tests · Review, CI & deploy |
| 5 | AI model provider? | **Claude (Anthropic)** |
| 6 | Interface? | **Web dashboard** |
| 7 | Where do code & deployments live? | **Local / self-hosted** — local git (or Gitea), deploy to own server/Docker |
| 8 | App types to support first? | **All**: full-stack web apps · APIs/backends · mobile apps · scripts/CLI tools |

**Notes:** Answer 8 is very broad for an MVP — see Q-001.

## 2026-12-02 — Session 1 (Round 3)

| # | Question | Answer |
|---|---|---|
| 9 | Which app type to build & prove first? | **Full-stack web apps** (others phased in later) — resolves Q-001 |
| 10 | Where does the factory itself run? | **Home server / NAS** (always-on; access later narrowed to LAN only, Q19) |
| 11 | Claude usage budget? | **Claude subscription** (Pro/Max via Claude Code) rather than pay-per-token API |
| 12 | Factory's own tech stack? | **TypeScript** — Next.js dashboard + Node backend + Claude Agent SDK (TS) |

**Notes:** Using a subscription means throughput is bounded by plan usage limits, and agents would run via Claude Code (headless) authenticated with the owner's account — see Q-002.

## 2026-12-02 — Session 1 (Round 4)

| # | Question | Answer |
|---|---|---|
| 13 | What to show at each approval gate? | **All**: rendered docs (with inline comments) · code diff with AI review notes · live preview URL · test & cost summary |
| 14 | Autonomy between gates? | **Unlimited until green** — keep iterating until tests/CI pass |
| 15 | Default stack for generated web apps? | **Chosen per project** — architecture agent proposes, owner approves at design gate |
| 16 | Isolation of code & secrets? | **Container per run** — own Docker container, no host access, per-project secret injection |

**Notes:** "Unlimited until green" can loop forever on an unsolvable failure and burn through subscription limits — see Q-003.

## 2026-12-02 — Session 1 (Round 5)

| # | Question | Answer |
|---|---|---|
| 17 | Notifications for gates / stuck runs? | **Dashboard only** — inbox/badge in the web dashboard |
| 18 | Backstop when stuck (Q-003)? | **Pause + notify** — same failure 5×, no progress for 30 min, or usage limit hit → pause, notify in dashboard, one-click resume. Resolves Q-003 |
| 19 | Remote access to dashboard? | **LAN only** |
| 20 | MVP "done" criteria? | **"Defined in the task requirement"** (owner's words) |

**Notes:** Q20 interpreted as: each run is done when the acceptance criteria in *that task's* approved spec are met, and the factory MVP itself is done when the MVP scope in `requirements.md` §1 is met. Pending confirmation — see Q-004.

## 2026-12-02 — Session 1 (Q-004 follow-up)

Owner confirmed the interpretation of Q20: per-run done = that spec's acceptance criteria; factory MVP done = scope in `requirements.md` §1. Q-004 closed.

## 2026-12-03 — Q-002 research

Researched official Anthropic docs. Result: feasible via the unmodified Claude Code CLI with the owner's own OAuth token, with an API-key fallback. Recorded in `docs/research/2026-12-03-claude-subscription-auth.md`; decision proposed as ADR-0002. New question Q-005 (which plan).

Owner accepted ADR-0002 (2026-12-03).

## 2026-12-03 — Session 2

| # | Question | Answer |
|---|---|---|
| 21 | Which Claude plan? (Q-005) | **Claude Pro** |
| 22 | (Owner request) Dashboard visual | Wants a **nice animated 2.5D/3D simulated office**: each agent is an employee at a desk; owner can see which job each agent is working on. Asked for more ideas → see `docs/product/office-view.md` |

**Notes:** Pro has the smallest usage limits and no monthly API credits, so the factory should default to one active agent at a time and queue the rest (NFR-009). The office view should make this visible (e.g. agents "on break" until the usage window resets).

### Session 2 — office view choices

| # | Question | Answer |
|---|---|---|
| 23 | Office view visual style (Q-006, part) | **Pixel-art 2.5D** isometric |
| 24 | Multiple projects in the office? | **One shared floor**, folders colour-coded per project |
| 25 | Employee roster? | **Fixed core team + temp hires** — PM, Architect, Engineer, QA, Reviewer, DevOps always present; temp engineers appear when parallel work is allowed |
| 26 | MVP polish level? | **Full polish** — core + Pro-limit visuals + day/night, idle animations, sound, replay, wall of fame |
| 27 | Art source? | **AI-generated sprites** |

**Notes:** Q-006 closed. With Pro (NFR-009) temp hires will rarely appear unless concurrency is raised. "Full polish" increases MVP scope noticeably — suggested build order is in office-view.md §8. Claude doesn't generate images, so the sprite tool is a new question (Q-007).

## 2026-12-03 — Session 2 (architecture review feedback)

| # | Topic | Owner decision |
|---|---|---|
| 28 | Source control for the factory's own code | **GitHub private repo** |
| 29 | Reverse proxy | **No Traefik** — use the existing homelab Nginx reverse proxy (assumed Nginx Proxy Manager, see Q-009) |
| 30 | Project name | Asked for suggestions → `docs/product/naming.md` |
| 31 | Dashboard login (NFR-010) | **Not needed** — NFR-010 withdrawn |
| 32 | Hardware (Q-008) | Proxmox host: **AMD Ryzen 9 9955HX, 96 GB RAM**. Factory gets a **dedicated VM** |

**Notes:**
- Generated apps stay in self-hosted Gitea (NFR-003). Only the factory's own source moves to GitHub.
- No login means anyone on the LAN can open the dashboard and approve gates. Accepted by owner.

## 2026-12-03 — Session 2 (follow-up)

| # | Topic | Owner decision |
|---|---|---|
| 33 | Where generated apps' code lives | **GitHub** (or other hosted git services such as Bitbucket). Replaces self-hosted Gitea |
| 34 | Ingress for previews/apps | **Random ports** on the VM, reached directly on the home network. **No proxy/domain entries**. Q-009 no longer needed |
| 35 | Project name (Q-010) | **PixelAtelier** |
| 36 | Git service auth (Q-011, part) | **Local SSH keys per git service on the VM**, set up by the owner. **No GitHub App** |

**Notes:** SSH covers clone and push only. Creating repos and opening/merging pull requests need each service's web API (token), or must be skipped. Open as Q-012.
| 37 | Does GitHub MCP avoid the token? | No. The GitHub MCP server also authenticates with a PAT/OAuth. Recommended: orchestrator calls the API directly. GitHub MCP is a possible **read-only** context tool for agents later |
| 38 | Repo creation & PRs (Q-012) | **Owner will create a GitHub token**, so PixelAtelier can create repos and open/merge PRs via the API. SSH is still used for push/pull |

Owner accepted ADR-0003 (2026-12-03). Project moves from Discovery to Setup.

## 2026-12-03 — Session 3 (office look)

| # | Topic | Owner decision |
|---|---|---|
| 39 | Office look | "For the pixel office, I want it to look like [pixtuoid](https://github.com/pixtuoid/pixtuoid)": a **top-down pixel office** (seen from slightly above) with a window wall and city skyline, wooden desks, chibi characters with name tags, sofas and plants. Replaces the isometric 2.5D style |
| 40 | Where the art comes from | **Our own art**: original sprites in the same style, stored as text pixel grids, not pixtuoid's sprites (pixtuoid is MIT; reusing its art was offered and declined). AI-generated sprites can replace them later (Q-007 stays open) |

**Notes:** pixtuoid was used only as a style reference: its README and screenshots were read, not its code or sprite files. Changes FR-021's style wording; ADR-0006 updated.

## 2026-12-03 — Session 4 (office as the home page)

| # | Topic | Owner decision |
|---|---|---|
| 41 | Character size | "Make the characters bigger, more like pixtuoid": chibi people about twice the old size relative to the room (20×24 art pixels, big heads) |
| 42 | Character animation | "Add more animation on the characters like pixtuoid": a four-frame walk with arm swing and a step dip, typing, blinking, breathing, dozing head-down with a drifting "z", thinking, a raised hand when waiting, cheering on a deploy, sipping coffee |
| 43 | Idle movement | "Add some movement on the characters (when it's idle, walk to the break room, etc.)", after checking how pixtuoid does it: idle agents get up now and then and walk (around walls, through doorways) to the coffee machine, fridge, water cooler, sofa, lounge, a window or a bookshelf. They chat when two meet, bring coffee back, and hurry to their desk when work arrives |
| 44 | Home page | "Make the office view the default main view of the dashboard": `/` is the office; `/office` redirects there |
| 45 | Dashboard features in the office | "Integrate all the features from the existing dashboard into the office view", with a bottom bar like pixtuoid's for status and messages: the bar shows live status, counts and spend, a ticker of the latest message, and buttons (with one-key shortcuts) for New run, Runs, Inbox, Apps, Team, Log and Help. Runs and gate reviews open in a drawer over the floor. The old dashboard stays as the list view at `/dashboard` |
| 46 | Header bar | "Remove the header bar, keep the screen's focus on the office view": the office home page is full screen with no header. The bottom bar already has the live status, inbox and list view. The list view and run pages keep the header |
| 47 | Office size | "Can the office size re-size based on the browser width/height?" Offered: zoom to fill, a floor plan that reflows, or zoom and crop. Chosen: **the floor plan reflows**. Rooms keep their size and furniture, but a wide screen gets one long building, a phone a tall one with a corridor, and anything in between the standard plan. The office switches plan live as the window is resized |
| 48 | Filling big screens | After seeing the wide plan: "I like the layout of this better [the standard plan]. Can you add more desks / objects / engineers inside the view to fill the space when rendering in a large screen? Keep this layout." The wide plan is dropped. The standard plan always stays as it is, and on wider or taller windows it grows **open-office annexes**: to the sides or along the front, with rows of desks, background staff, a water cooler and a sofa. Phones keep the tall plan |
| 49 | Desks inside the rooms | After seeing the annexes: "Can we spawn those desks inside the existing rooms (instead of a new open office)? We can enlarge the existing rooms but keep the same layout", where layout means the order and position of the rooms, not their exact sizes. The annexes are dropped. On wider or taller windows the same rooms stretch, keeping their order left to right and top to bottom, and the extra space in the team rooms (product, architecture, engineering, QA, review, ops) fills with desks and background staff. Each room's furniture stays against the same wall or in the middle |
| 50 | Fill the window, tidy desks, decor | With a screenshot of the stretched office: "the office view is not filling all the space of the browser window"; "keep the space/position of those desks in even space; position in aligned to each desks"; "we can have more sofa / objects in the rest spaces / decoration in each rooms to fill the space". The floor plan is now sized from the window itself at the chosen zoom, so the office reaches the edges (within a tile). Staff desks sit on one grid per room (2 tiles between columns, 1.5 between rows) lined up with the team's own desk. Spare floor gets sofas (in the rooms and in sofa corners along the hall), shelves, filing cabinets, floor lamps and plants; the server room gets extra racks |
| 51 | Rest areas | "Can we have more different objects in the reception/break/main rest space/my office room? like TV, gaming space/decorations". New pieces, each with spots people use: a game corner (TV and console, two beanbags, a rug), a TV on its own, arcade machines, foosball, ping-pong, a drinks machine, an aquarium, armchairs with a side table; plus a coat stand and a trophy case on the walls. The break room tries a game corner, else a TV, then arcades, drinks and foosball; reception an aquarium and armchairs; your office a TV and armchairs, with your desk moved to the left in stretched plans; the hall a game corner, ping-pong, arcades, foosball, drinks and an aquarium either side of the lounge, most wanted nearest. What fits depends on the window size |
| 52 | Animated TVs; a steady layout on resize | With a screenshot of the office at 2000 px wide: "make the TV screens animate with the game playing"; "the layout / object positions is very nice and i love it. However it's wired that when resizing down the browser window, some new objects are spwanning and disappearing. Can you keep a version as a base, and add objects only when extending the size?" Every TV now plays a short looping game (a runner hops a slime and grabs a star while the hills scroll), with TVs at different points in the loop and a still frame with reduced motion. The layout at that window (a 41 × 16 floor) is kept as the base: a smaller window shows only the base objects that still fit, and a bigger one shows the base plus more, so resizing never makes an object appear while shrinking or vanish while growing. Rooms never get smaller as the window grows, and staff desks keep who sits at them |
| 53 | Seated people, walk speed, missing team | With a screenshot of their office showing staff on the armchairs: "the rendering is perfect when the engineer seat on the desk's seat. however when it's seat on the sofa, the engineer body will be overlapped by the sofa."; "please re-check the staff movement speed. it's normal when leaving the seat to common space, but it will become super fast when going back to the seat"; "all named staffs (PM / engineer / QA / ..etc) are disappeared". Fixes: people sitting on sofas, armchairs and beanbags now draw in front of them (seats sit up to 0.3 tiles behind the furniture's base, which the 4px depth lift did not cover). The walk back to work was a run (4 tiles/s, against 2.3 when going out, and background staff go back every minute or two); it is now a brisk walk (2.6). The named team was missing because the dev web server could not reach an orchestrator (`ORCHESTRATOR_URL`, default `localhost:4000`, was not running), and once one was back nothing reloaded the team: the page now retries every 5 s while offline, reopens the live stream the browser had given up on, reloads when it reconnects, and says on the floor that the orchestrator is unreachable. |
| 54 | No glow on background staff | "there are some green highlight (circle?) on the dummy engineers which makes the office view confused". The green circles were the desk monitor glow, which background staff got in the default (green) colour whenever they worked, strongest at night. Background staff no longer light their desks; only named agents do, coloured by the tool in use. |
| 55 | Weather and light; a better run panel | "wanna add the pixtuoid's time effect and weather effect (outside the window and the light/sun effect)"; "the run panel ui is hard to use, any more better idea to remake it?" Asked how to remake the run panel (story timeline, a checklist with a details pane, or tabs); answer: **Story timeline**. Weather: pixtuoid's sky code was read for behaviour ([research note](../research/2026-12-04-pixtuoid-sky-and-weather.md)) and re-done in our own code and art. The window wall now shows the sun and moon (with its real phase) crossing the sky, stars, drifting clouds, and the weather (clear, cloudy, rain, storm with lightning, snow in winter, fog), the same for everyone and changing every 15 minutes with a short blend. Sunbeams fall through the panes onto the floor, leaning with the sun; heavy weather dims the office; lamps glow at night. `?weather=storm&hour=21` forces a sky for demos. Run panel: the run is told as a story, newest round first. Each round is the pipeline from where it (re)started, with why it went back ("You sent it back: …", or the failure). Each step shows who worked on it, how long it took, how it ended and a one-line result (e.g. "12 tests passed"), and opens to its documents and activity. What needs you (a gate, a pause, a stop) sits at the top, with links to the preview and the pull request. |
| 56 | Projects, and changes to an existing app | "can i define the list of projects (without repo setting) and create a new run to add feature on existing project?" Feature runs on a project already worked through the API (`projectId`), but the web form only took a repo URL, projects could not be added on their own, and a project with no repository could not take a change. Proposed a Projects panel, a project picker for new runs, and changes to apps kept only in the factory; answer: "Yes, build it". Now: a Projects panel (P, and in the list view) lists each project with where its code lives, its runs and its live app, and adds one by name with an optional existing repository. "New run" on a project, or "Change an app" in New run, picks it from a list (or another repository). A project with no code yet is built from scratch as a new app in that project; one kept only in the factory is changed from its local copy, and gets a GitHub repository at Design when GitHub is set up. New FR-024. |
| 57 | Delete projects, models per stage, fewer reviews, QA evidence, no comments | "add a way to delete a project"; "add a way to configure the AI model for each stage"; "wanna automate most of the review (only ask human review if you think it's a huge changes / is required)"; "provide evidence (screenshots) of the self-QA on the final report. human will not review code by default. human will review the evidence (input/ output), and/or the final website."; "add coding restriction -> no comments". Not asked back; decided and recorded for review (Q-014). Delete: removes the project from the factory and keeps its GitHub repository; refused while a run is in progress. Models: per stage in Settings (S). Gates: "ask when it matters" by default, where the agent says whether the owner is needed and hard rules (size, risk, unchecked criteria, an earlier rejection) also ask; "always ask" per gate. Evidence: QA writes browser/HTTP steps per criterion, the factory runs them in headless Chromium against the preview and then the live app, and shows each step, its response and screenshots at the release gate and in the run's report; the diff is behind "Show code changes". No comments: on by default for generated apps (not the factory's own code); a diff scan sends comments back before the AI review. New FR-025–FR-029, FR-008 modified, ADR-0007. |
| 58 | Relaunch a deployed app | "the project is written as `live` but the actual URL is not accessible. Provide a way to relaunch it." Cause: on the owner's Mac the factory runs apps as local processes (`SANDBOX=local`), and they stop whenever the orchestrator restarts, while the factory still listed them as live. Not asked back. The Deployed apps panel now checks each app and says Running or Not responding, with a Relaunch button that starts it again from the deployed commit on the same address; a failed relaunch shows why, with the app's logs. The factory also relaunches stopped apps by itself when it starts. New FR-030. |
| 59 | One panel for projects and apps; a broken run page; clearing lists | Asked what the Apps and Projects panels are for, then: "merge Apps into Projects"; "http://localhost:3000/?project=…&run=… shows error"; "add clear up buttons to Runs / Inbox panel". Not asked back. Apps is gone: each deployed project in Projects shows its address, whether it answers, and Relaunch (old `?panel=apps` links open Projects). The run page error was a damaged local database (PGlite): seven stored documents of two runs could not be read. Cause: restarts started a new orchestrator while the old one was stuck shutting down (its live-update stream kept the server open), so two processes wrote the same database. The database was rebuilt from a backup with the seven documents restored from the runs' git history; the factory now locks its database folder and closes live streams on shutdown. Runs gets "Clear finished" (hides done and failed runs; they are kept, with "Show cleared"); Inbox gets "Clear all" (deletes the messages). New FR-031, FR-032; FR-030 modified. |
| 60 | A fixed office camera | "remove the top left 3 camera control"; "disable swipe / zoom on the office ui". Not asked back. The Room, Follow and Fit controls are gone, along with the F key. The office always shows the whole floor, fitted to the screen: dragging, swiping, scrolling and pinching over it no longer pan or zoom it, and pinching over it no longer zooms the page. Taps and clicks on people and folders still work, and the Replay menu stays. Picking someone in the Team panel now selects them on the floor instead of following them. |
| 61 | TVs off when nobody plays | "game tv is animated even no one is playing". Not asked back. A TV now plays its game only while someone has arrived at one of its places (the beanbags of a game corner, or the spot in front of a TV on its own), not while they are still walking over; otherwise its screen is off (dark glass). FR-023 modified. |
| 62 | A deploy that checked the old app | "DevOps has finished his job but the run is still showing Deploy running" (run "add current weather"). Not asked back. Two causes. After DevOps shipped, QA checked the live app for about 40 seconds with nobody shown at work, so the run looked stuck at Deploy; QA now shows "Checking the live app" then. And the live app was not the new one: a copy of Hello page left running since the factory was force-stopped on 2026-12-04 still held its port, so the new copy could not start, the health check got the old copy's answer, and QA's checks failed on the old page and sent the run back to Build. Starting an app now stops a leftover copy of that same app on its port (known by running from the app's folder), refuses with who holds the port if it is anything else, and trusts a health answer only while the new copy is running. The run was paused so the engineer would not chase failures that were not in the code. |
| 63 | No QA after the app goes live | Asked why the weather run went back to Build after Deploy. Explained that QA re-ran its checks on the live app and they failed on the leftover old copy. Owner: "QA no need to run after app goes live since the same deliverable should have been well verified during QA stage." Deploy now ends once the app is up and answers its health check; a failed deploy still goes back to Build. The run report shows QA's evidence from the preview and links the deployed app. The weather run, whose approved build was already merged and live, was marked done; the engineer's extra commit made after the false failure stays unmerged on the run branch. ADR-0007 amended. |
| 64 | Why the Tokyo run asked at review | "please check my current run, please explain why i'm being asked in the review stage". Explained: the Reviewer approved at low risk, but QA marked 7 of 9 checks "not checked" because they were about code, outbound calls, environment variables and the README, and any unchecked criterion makes the release gate ask. The Reviewer also could not run `npm test` because the command needed approval. Offered to stop asking for checks the factory's passing test run covers; owner: "Yes, change it". Then, of the Reviewer's blocked `npm test`: "can you fix it?". QA now names the test files behind a check it can't show from outside; if those files are in the reviewed commit and unchanged since the factory's test run passed, the check counts as "Covered by tests" and does not ask (FR-027, ADR-0007 amended). In local development every agent could run no shell command at all (Claude asked for approval in a headless run); agents may now run read-only git, the npm install/test/build steps, the manifest's own commands and, for QA, `curl` to the preview (ADR-0008). |
| 65 | Agents on the factory VM | Owner: "isn't claude run in auto mode which won't ask for permission for running shell commands?" Explained the factory starts agents in `acceptEdits`, and a headless test of auto mode ran every command, including `curl` to another site and reading `~/.ssh/config`. Owner: "i'm going to run it inside my VM on a proxmox server and inside that VM i will prepare the claude cli and gh shell commands to access my claude and git repo. i will also install docker for you to launch and test projects. i'd like to enable auto mode on that env, but keep allow-list on this mac for testing." Recommended keeping agents in containers; owner: "to keep it simple, run the agents directly on the VM, so that the agents can use verify all my app with Docker container. I think all my apps are designed with a Docker container to run and it's easier for agents to verify". On apps with several containers needing `compose.yaml` later: "yeah it's fine and i think it will be used soon". Asked for the build, VM deployment steps and the GitHub token's permissions. Built `SANDBOX=host` (auto mode, agents on the VM, `GH_TOKEN` for `gh`) and apps from their own `Dockerfile` (ADR-0009); NFR-013, NFR-014 modified; deploy guide rewritten for the VM ([research note](../research/2026-12-05-github-token-permissions.md)). Compose apps are a follow-up. |
| 66 | Apps with several containers | From S4-Q65: on apps that need `compose.yaml`, the owner said "yeah it's fine and i think it will be used soon". Not asked back. Built: an app with `compose.yaml` runs as a compose project for the preview and the live app; the service `app` (or the manifest's `service`) serves it on the factory's port with `PORT` and the settings; a preview's volumes are removed with it and a live app's are kept, also when its project is deleted ([ADR-0010](../adr/0010-compose-apps.md)). FR-007, FR-014 unchanged. |
| 67 | Data of a deleted project's app | Told that deleting a project kept its compose app's volumes. Owner: "remove the volumes when a project is deleted". Not asked back. Deleting a project now removes its live app with its volumes; redeploys and relaunches still keep them. The delete dialog now says the live app "stops and loses its data" ([ADR-0010](../adr/0010-compose-apps.md)). |
| 68 | The PM asks with options and pictures | "during the requirement planning stage, i want the PM to collect more function requirements and non functional requirements from me, with suggested/recommended options, with graph/charts/images to explain the issue, in a nice HTML format if required. reading a lot of text is very hard so keep those text simple". Not asked back. Built: a new Questions step after Spec. The PM sends up to 8 short questions (Feature or Quality), each with 2–5 options, its pick already chosen, a one-line reason, and a picture (SVG, PNG, JPG or a small HTML page, shown with no network access). The owner clicks to answer or types their own words; the PM then writes the spec with FRs and NFRs naming the answers. Always on a new app; at most 3 rounds ([ADR-0011](../adr/0011-pm-questions-before-the-spec.md)). New FR-033. |
| 69 | More requirements in my own words; a second round | Two points. "add a free text box in the question stage for me to add more requirements at the bottom": the questions screen now ends with "Anything else?", an optional box for more requirements in the owner's words. It is sent with the answers, kept with the round, quoted to the PM, and shown under "Your answers" at the spec gate; the spec names it as "(owner's notes)". And "will the question stage re-run after my answer? if more questions appeared after my answer": yes. After each answer the PM runs again and may ask a new round if the answers or notes raised something that changes what gets built, up to 3 rounds; after that it decides what's left itself and lists it under Assumptions. FR-033 modified. |

**Notes:** this time pixtuoid's source was read, as the owner asked (Q43), to learn how its people move: idle trips, stay times, A* routes, chat turns, walk speeds and the footer. The behaviour was re-implemented in our own code with our own numbers and art; no code or sprites were copied ([research note](../research/2026-12-03-pixtuoid-office-behaviour.md)). New FR-023 (reflowing floor plan added for Q47, open-office annexes for Q48, replaced by stretched rooms for Q49, sized to the window with aligned desks and decor for Q50, game and rest pieces for Q51, animated TVs and a layout that only grows for Q52); FR-021 notes updated; ADR-0006 revised. Q55: pixtuoid's sky, weather and light code was read the same way, for behaviour only ([research note](../research/2026-12-04-pixtuoid-sky-and-weather.md)).

