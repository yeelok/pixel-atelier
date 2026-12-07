# 0011. The PM asks the owner questions before writing the spec

- Status: Accepted
- Date: 2026-12-07

## Context

The PM wrote the spec straight from the owner's idea. The owner wants the PM to collect more
functional and non-functional requirements from them first, "with suggested/recommended
options, with graph/charts/images to explain the issue, in a nice HTML format if required",
and said "reading a lot of text is very hard so keep those text simple" (S4-Q68).

Questions to settle: where the asking happens in the run, what form the questions take, how
pictures made by an agent are shown safely in the dashboard, and when the PM asks at all.

## Options considered

Where the asking happens:

1. **Comments at the spec gate.** Already exists, but the owner then reads a full spec to
   steer it, which is the long text they want to avoid.
2. **A chat with the PM.** Flexible, but slow to answer and still mostly text.
3. **A questions stage between Spec and the spec gate.** The PM writes a small questions file
   instead of the spec; the run waits for the owner; the PM runs again with the answers.

The form of the questions:

1. **Free text.** Easy for the PM, hard for the owner.
2. **Multiple choice with one recommended option, a short "why", and an optional picture.**
   The owner can accept everything with one click and only change what they disagree with.

How pictures are shown:

1. **Inline in the dashboard page** (SVG or HTML from the agent inserted into the DOM). An
   agent-made file could run script in the dashboard's origin and call its API.
2. **Served by the orchestrator with a strict Content-Security-Policy**: images through
   `<img>`, HTML pages in an `<iframe sandbox="allow-scripts">`.

## Decision

- A new stage **`questions`** after `spec`: `spec --ASK--> questions --ANSWER--> spec`. The
  run can be stopped while it waits. It counts as a stage that needs the owner: it raises a
  notification, shows in the status bar and office like a gate, and the dashboard opens the
  questions on the run.
- The PM writes `.pixel-atelier/questions.json` (zod `QuestionsFile`) instead of the spec, and
  stops. Each question is functional ("what it does") or non-functional ("how well"), has 2–5
  options with **exactly one recommended** (at least one for a multiple-choice question), a
  short `why`, and at most one picture. At most 8 questions a round. An invalid file goes back
  to the PM once with the validation errors.
- Pictures go in `.pixel-atelier/questions/`: SVG (preferred), PNG, JPG, or one
  self-contained HTML page, each at most 1 MB. The factory copies them out of the workspace
  to `DATA_DIR/questions/<run>/r<round>-<file>`, so later stages can't change them. A missing
  or too-large picture is dropped with a warning; the question still shows.
- `GET /api/runs/:id/questions/:file` serves them with `X-Content-Type-Options: nosniff` and
  a CSP:
  - images: `default-src 'none'; style-src 'unsafe-inline'; sandbox` (an SVG opened on its
    own runs no script);
  - HTML: inline script and style only, `data:`/`blob:` images and fonts, no network,
    `form-action 'none'`, `sandbox allow-scripts` (an opaque origin, so it can't reach the
    dashboard or its cookies even when opened in its own tab).
  The dashboard proxy forwards both headers.
- The dashboard shows each question as a card: Feature/Quality badge, the question, the
  PM's why, the picture, and big option cards with the recommended one **already chosen**.
  "Something else…" opens a text box. "Use all suggested" resets to the PM's picks. At the
  bottom, "Anything else?" takes more requirements in the owner's own words (optional, up to
  4000 characters; S4-Q69). They are stored with the round as `notes` and given to the PM as a
  quote. Answers go to `POST /api/runs/:id/answers`, checked with `checkAnswers` (400 on a missing or
  unknown option, 409 if the run isn't waiting).
- The PM then writes the spec with **Functional requirements (FR-n)** and **Non-functional
  requirements (NFR-n)**, each naming the answer it comes from (Qn). The spec gate shows
  "Your answers" next to the spec.
- When it asks: the PM **must** ask in round 1 of a new app (greenfield), **may** ask on a
  change to an existing app or after answers raised something new, and may not ask after
  **3 rounds**. The PM's system prompt asks for short, plain sentences everywhere.

## Consequences

- New apps always stop once for the owner before the spec. Routine runs with automatic gates
  still stop there; that's the point of this round.
- Rounds are stored in the kv store under `questions:<run>`, not in a new table. Pictures are
  removed with their project.
- The fake PM asks (with an SVG and an HTML picture) only for runs whose title contains
  `[questions]`, so the existing tests and demos run as before.
- Agent-made HTML runs script in the owner's browser, inside the sandbox above. It can't
  load anything from the network, so it can't send data anywhere.
