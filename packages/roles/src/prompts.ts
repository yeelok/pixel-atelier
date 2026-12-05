import type { RunKind } from '@pixel-atelier/events';

import {
  GATE_CHECK_PATH,
  MANIFEST_PATH,
  QA_PLAN_PATH,
  REVIEW_PATH,
  designPath,
  specPath,
  tasksPath,
} from './conventions.js';

/** Feedback carried into a stage: gate comments, review findings, test failures, etc. */
export type Feedback = { source: string; text: string };

export type RunContext = {
  runId: string;
  kind: RunKind;
  title: string;
  /** The owner's idea or ticket. */
  input: string;
  feedback: Feedback[];
  /** The owner's coding rules (settings). */
  rules?: { noComments: boolean };
  /** The factory runs the app from its own Dockerfile or compose.yaml (ADR-0009, ADR-0010). */
  dockerfile?: boolean;
};

function dockerfileSection(ctx: RunContext, check: boolean): string {
  if (!ctx.dockerfile) return '';
  const project = `check-${ctx.runId.toLowerCase()}`;
  return `

## How the factory runs the app

The factory builds the app from the \`Dockerfile\` at the repository root and runs the image for
the preview and for the live app, with \`PORT\` set to the manifest's \`port\` and the project's
settings as environment variables. The image's own command must start the app, listening on
\`PORT\` on all interfaces (\`0.0.0.0\`) and answering \`healthPath\`. Keep a \`.dockerignore\`
that leaves out at least \`node_modules\`, \`.git\` and \`.pixel-atelier\`.

If the app needs more than one container (for example a database), also add \`compose.yaml\` at
the repository root. The factory then runs it with \`docker compose\` as one project, for the
preview and the live app:

- The service that serves the app is named \`app\` and is built from the \`Dockerfile\`. (If it
  must have another name, put it in the manifest as \`"service"\`.) Only that service gets
  \`PORT\` and the settings as environment variables, and only its port is published.
- Don't publish host ports or set \`container_name\`: the factory publishes the app's port and
  drops the others, so a preview and the live app run side by side.
- Services reach each other by service name (e.g. \`postgres://db:5432\`). The settings can
  also be used as \`\${NAME}\` in \`compose.yaml\`, e.g. to give a database its password.
- Keep data in named volumes. The live app's volumes are kept across deploys; a preview's are
  removed with it.${
    check
      ? `

Before you finish, build the image and run it with \`docker build\` and \`docker run\` to check it
starts and answers, then remove the container and image you made. With \`compose.yaml\`, run
\`docker compose --project-name ${project} up --build --detach\` instead and check the app answers
(it publishes no port: use a throwaway override file that publishes a free one, or
\`docker compose exec\`), then remove everything with
\`docker compose --project-name ${project} down --volumes --rmi local\`.`
      : ''
  }`;
}

function rulesSection(ctx: RunContext): string {
  if (!ctx.rules?.noComments) return '';
  return `

## Coding rules

- **No comments in code.** Do not write \`//\`, \`/* */\`, \`#\` or \`<!-- -->\` comments, JSDoc or
  docstrings, in any source file you create or change. Make the code explain itself with clear
  names and small functions. Remove comments that scaffolding tools generate. Only tool
  directives are allowed (e.g. \`eslint-disable\`, \`@ts-expect-error\`, a shebang). The factory
  checks every added line and sends the work back if a comment is found.`;
}

/**
 * Asks the agent whether the owner needs to review this stage, so routine work can go on
 * without waiting (the gate's "auto" policy).
 */
function ownerCheckSection(when: string[]): string {
  return `

## Does the owner need to look?

The owner only reviews what needs a human decision. Write \`${GATE_CHECK_PATH}\`:

\`\`\`json
{ "askOwner": false, "reasons": ["One short line per reason, for the owner."] }
\`\`\`

Set \`askOwner\` to true if any of these apply, and say which in \`reasons\`:
${when.map((w) => `- ${w}`).join('\n')}

Otherwise set it to false, with one reason saying why it is routine. Be honest: when in doubt,
ask.`;
}
function feedbackSection(feedback: Feedback[]): string {
  if (feedback.length === 0) return '';
  const items = feedback.map((f) => `### From ${f.source}\n\n${f.text.trim()}`).join('\n\n');
  return `\n\n## Feedback to address\n\nA previous attempt was sent back. Address every point below.\n\n${items}`;
}

function header(ctx: RunContext): string {
  const what =
    ctx.kind === 'greenfield'
      ? 'a new web application, built from scratch in this (empty) repository'
      : 'a change to the existing application in this repository';
  return `# Run ${ctx.runId}: ${ctx.title}\n\nThis run delivers ${what}.\n\n## Owner's request\n\n${ctx.input.trim()}`;
}

export function specPrompt(ctx: RunContext): string {
  const path = specPath(ctx.runId);
  return `${header(ctx)}

## Your task

Write the spec to \`${path}\` with these sections:

1. **Summary**: one paragraph.
2. **User stories**: "As a ..., I want ..., so that ...".
3. **Acceptance criteria**: a checklist of \`- [ ] AC-n: ...\` lines (FR-020). These decide when
   the run is done, so make each one observable and testable.
4. **Out of scope**.
5. **Assumptions**: anything you decided because the request was unclear.
${ctx.kind === 'feature' ? '\nRead the existing code first so the spec fits what is already there. Scope the spec to the ticket only.' : ''}
Do not write any application code.${ownerCheckSection([
    'The request is ambiguous and you made product decisions the owner may disagree with.',
    'It is big: a new product area, or more than about 10 acceptance criteria.',
    'It touches money, personal data, accounts or sign-in, deleting data, or paid outside services.',
    'It changes or removes behaviour that existing users rely on.',
  ])}${feedbackSection(ctx.feedback)}`;
}

export function designPrompt(ctx: RunContext): string {
  return `${header(ctx)}

The approved spec is in \`${specPath(ctx.runId)}\`. Read it first.

## Your task

1. Write \`${designPath(ctx.runId)}\`: architecture overview, main components, data model, and
   how each acceptance criterion will be tested.
2. ${
    ctx.kind === 'greenfield'
      ? 'Choose the tech stack and record it as an ADR in `docs/adr/0001-tech-stack.md` (context, options considered, decision, consequences). Prefer a single Node.js web app (e.g. Next.js, or Vite + Express) unless the spec needs something else.'
      : 'If the change needs a new significant technology or pattern, record it as a new ADR in `docs/adr/`. Otherwise keep the existing stack.'
  }
3. Write \`${tasksPath(ctx.runId)}\`: an ordered checklist of small implementation tasks, each
   naming the acceptance criteria it covers.
4. ${
    ctx.kind === 'greenfield'
      ? `Scaffold the project skeleton and create \`${MANIFEST_PATH}\``
      : `Create or update \`${MANIFEST_PATH}\` to match how this repository is installed, tested, built and started`
  }:
   \`\`\`json
   { "install": "npm ci", "test": "npm test", "build": "npm run build", "start": "npm start", "port": 3000, "healthPath": "/" }
   \`\`\`
   Make sure a lockfile exists if the install command needs one.${dockerfileSection(ctx, false)}${rulesSection(ctx)}${ownerCheckSection(
     [
       'The stack is unusual, or (for an existing app) you change the stack or add a framework.',
       'It adds a database, a data migration that changes or deletes existing data, or an outside service.',
       'It touches security: sign-in, permissions, secrets, payments or personal data.',
       'The plan is big: more than about 15 tasks.',
     ],
   )}${feedbackSection(ctx.feedback)}`;
}

export function buildPrompt(ctx: RunContext): string {
  return `${header(ctx)}

Read the spec (\`${specPath(ctx.runId)}\`), the design (\`${designPath(ctx.runId)}\`) and the
task list (\`${tasksPath(ctx.runId)}\`).

## Your task

Implement every task, with automated tests covering every acceptance criterion. Tick tasks off
in \`${tasksPath(ctx.runId)}\` as you finish them. Then run the install, test and build commands
from \`${MANIFEST_PATH}\` and keep fixing until all of them pass.${dockerfileSection(ctx, true)}${rulesSection(ctx)}${feedbackSection(ctx.feedback)}`;
}

export function reviewPrompt(ctx: RunContext & { baseRef: string }): string {
  return `${header(ctx)}

The spec is \`${specPath(ctx.runId)}\` and the design is \`${designPath(ctx.runId)}\`.

## Your task

Review the change with \`git diff ${ctx.baseRef}...HEAD\`. Then write \`${REVIEW_PATH}\`:

\`\`\`json
{
  "verdict": "approve",
  "summary": "One paragraph for the owner.",
  "findings": [
    { "file": "src/app/page.tsx", "line": 42, "severity": "blocker", "comment": "What is wrong and how to fix it." }
  ],
  "risk": "low",
  "askOwner": false,
  "ownerReasons": ["Why the owner should (or need not) look before release."]
}
\`\`\`

- \`verdict\` is "approve" or "changes_requested". Request changes only for blocker or major
  findings.
- \`severity\` is one of "blocker", "major", "minor", "nit".
- \`line\` is the line number in the new version of the file.
- \`risk\` is "low", "medium" or "high": how likely the release is to hurt users or data.
- The owner does not read code; they look at QA's evidence and the app. Set \`askOwner\` to
  true only if a human should decide before release: a big or risky change, security or data
  concerns, behaviour users rely on changes, or anything you are unsure about.${
    ctx.rules?.noComments
      ? '\n- The project rule is no comments in code: report any comment the change adds as a major finding.'
      : ''
  }`;
}

export function qaPlanPrompt(
  ctx: RunContext & { appUrl: string; criteria: { id: string; text: string }[] },
): string {
  const list = ctx.criteria.map((c) => `- ${c.id}: ${c.text}`).join('\n');
  return `${header(ctx)}

The app is running at ${ctx.appUrl}. The spec is \`${specPath(ctx.runId)}\`.

## Your task

Write a plan that proves each acceptance criterion on the running app:

${list}

The factory runs your plan in a headless browser (1280 × 800) against the app, takes a
screenshot at the end of each check, and shows the owner your steps and the screenshots as the
evidence for the release. Fetch the app's pages first so your steps match what is really there.

Write \`${QA_PLAN_PATH}\`:

\`\`\`json
{
  "checks": [
    {
      "criterion": "AC-1",
      "title": "A visitor adds a todo",
      "steps": [
        { "do": "goto", "path": "/" },
        { "do": "fill", "label": "New todo", "value": "Buy milk" },
        { "do": "click", "role": "button", "name": "Add" },
        { "do": "expectText", "text": "Buy milk" }
      ]
    },
    {
      "criterion": "AC-2",
      "title": "The API lists todos",
      "steps": [{ "do": "request", "method": "GET", "path": "/api/todos", "status": 200, "contains": "Buy milk" }]
    },
    {
      "criterion": "AC-3",
      "manual": "Why it can't be shown in a browser or over HTTP.",
      "tests": ["test/todo-store.test.js"]
    }
  ]
}
\`\`\`

Steps (\`do\`):
- \`goto\` \`path\`; \`click\`, \`fill\` (\`value\`), \`select\` (\`value\`), \`check\`, \`press\` (\`key\`).
- \`expectText\` / \`expectNoText\` (\`text\`), \`expectUrl\` (\`path\` it contains).
- \`request\` (\`method\`, \`path\`, optional \`body\`, \`status\`, \`contains\`): an HTTP call, shown with
  its response.
- \`screenshot\` (\`caption\`) for an extra picture mid-check; \`wait\` (\`ms\`, at most 5000).
- Target elements by \`label\`, \`placeholder\`, \`role\` + \`name\`, \`text\`, \`testId\` or \`css\`
  (in that order of preference). Paths are relative to the app (start with \`/\`).

Each check starts in a fresh browser, so open a page first. Write at least one check for every
criterion, in order. Use \`manual\` only when a criterion truly can't be observed from outside
(e.g. which runtime version is used), and say why. If the app's own tests cover it, list those
test files in \`tests\` (paths from the repo root). Read them first: name only files whose tests
really check the criterion. The factory's test run has already passed on this code, so a check
with tests counts as covered; one without is sent to the owner to confirm.${feedbackSection(ctx.feedback)}`;
}
