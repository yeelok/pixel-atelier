# 7. Automatic gates and QA evidence

- Status: Proposed
- Date: 2026-12-04

## Context

Every run stopped three times for the owner (spec, design, release, FR-008), and the release gate
asked them to read a code diff. The owner wants most reviews automated: "only ask human review if
you think it's a huge changes / is required". At release they will not read code by default. They
will look at evidence that the self-QA really happened (what was done, what came back, and
screenshots) and at the app itself (S4-Q57).

Before this change, QA was an agent that looked at the deployed app and wrote a pass/fail report.
The owner had only the agent's word for it.

## Options considered

1. **Turn gates off with a setting.** This is simple, but the owner is never asked, even about a big
   or risky change.
2. **The agents decide, and the factory adds its own rules.** Each stage's agent says whether the
   owner needs to look and why. The orchestrator also asks on hard rules the agent can't argue
   with (size, risk, unchecked criteria, an earlier rejection). The cost is one more file per stage
   and some thresholds to tune.
3. **QA evidence from the agent itself** (it takes screenshots with its own browser). It needs
   no new code in the orchestrator. But the screenshots would come from an untrusted workspace and
   could be made up or stale.
4. **QA writes a plan and the orchestrator runs it.** QA turns each acceptance criterion into
   browser or HTTP steps. The orchestrator runs those steps in its own headless Chromium against
   the preview, then against the live app. The pictures and responses are the factory's own
   record. The cost is Playwright and Chromium in the orchestrator, and a small step language.

## Decision

Options 2 and 4.

**Gates.** Each gate has a policy in Settings: `auto` (the default) or `always`.
- Under `auto` a gate approves itself and the run goes on, unless one of these applies:
  - The PM or the Architect sets `askOwner` in `.pixel-atelier/gate-check.json`, with reasons.
  - The Reviewer sets `askOwner` in `review.json`, with reasons.
  - The spec has more than 12 acceptance criteria.
  - The task list has more than 20 tasks.
  - The change is more than 1500 lines.
  - The Reviewer rates the risk "high".
  - Any criterion could not be checked automatically. Amended 2026-12-05 (S4-Q64): a criterion
    QA can't show from outside counts as checked when QA names the test files that cover it and
    each is in the reviewed commit, unchanged since the factory's own test run passed on it
    (status `tested`, "Covered by tests"). One with no tests, or whose tests aren't in that
    commit, still asks the owner.
  - The owner already sent this gate back once in the run.
- A gate that approves itself records `gate.decided` with `auto: true` and the reasons, and
  sends no notification.
- When the owner is asked, the gate shows "Why you're asked".

**Evidence.**
- QA writes `.pixel-atelier/qa-plan.json`. Its steps are `goto`, `click`, `fill`, `select`,
  `check`, `press`, `expectText`, `expectNoText`, `expectUrl`, `request`, `screenshot` and `wait`.
  Elements are found by label, placeholder, role and name, text, test id or CSS selector.
- The orchestrator runs the plan with `playwright-core` and headless Chromium:
  - each check gets a fresh browser context at 1280 × 800;
  - each step has a 10-second limit;
  - the browser may only load from the app's own origin;
  - HTTP requests follow no redirects.
- Screenshots go to `DATA_DIR/evidence/<run>/` and are served at
  `/api/runs/:id/evidence/:file`. Both the run id and the file name are checked against strict
  patterns.
- The plan runs against the preview during review. A failure sends the work back to build with
  the failing steps.
- ~~After deploy, the same plan runs against the live app.~~ Withdrawn 2026-12-05 (S4-Q63): the
  release is the build QA already verified on the preview, so Deploy ends once the app is up and
  answers its health check. A failed live check had sent a correct run back to build when an old
  copy of the app still held the port.
- The release gate shows the evidence first. The reviewer's summary comes next, and the diff is
  behind "Show code changes". A finished run shows a report with QA's evidence from the preview and a link to the deployed
  app.

## Consequences

- Most runs finish without the owner. The owner sees a report, and a gate only stops a run when
  something needs a human.
- The thresholds are guesses. They are constants in the executor (`MAX_CRITERIA`, `MAX_TASKS`,
  `MAX_CHANGED_LINES`) and can be tuned. Q-014 asks the owner to confirm them.
- The orchestrator image gets Chromium (about 300 MB). CI installs Chromium for the unit tests.
  If Chromium is missing, the run pauses with a message saying how to install it.
- What QA cannot show from outside, such as which runtime version is used, appears as "not
  checked", and the release gate then asks the owner.
- The evidence is only as good as the plan. A plan with weak checks passes weakly. The owner sees
  every step, so a thin plan is visible.
