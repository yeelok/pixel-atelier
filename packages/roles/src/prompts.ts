import type { RunKind } from '@pixel-atelier/events';

import {
  ACCEPTANCE_PATH,
  MANIFEST_PATH,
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
};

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
Do not write any application code.${feedbackSection(ctx.feedback)}`;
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
   Make sure a lockfile exists if the install command needs one.${feedbackSection(ctx.feedback)}`;
}

export function buildPrompt(ctx: RunContext): string {
  return `${header(ctx)}

Read the spec (\`${specPath(ctx.runId)}\`), the design (\`${designPath(ctx.runId)}\`) and the
task list (\`${tasksPath(ctx.runId)}\`).

## Your task

Implement every task, with automated tests covering every acceptance criterion. Tick tasks off
in \`${tasksPath(ctx.runId)}\` as you finish them. Then run the install, test and build commands
from \`${MANIFEST_PATH}\` and keep fixing until all of them pass.${feedbackSection(ctx.feedback)}`;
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
  ]
}
\`\`\`

- \`verdict\` is "approve" or "changes_requested". Request changes only for blocker or major
  findings.
- \`severity\` is one of "blocker", "major", "minor", "nit".
- \`line\` is the line number in the new version of the file.`;
}

export function acceptancePrompt(
  ctx: RunContext & { appUrl: string; criteria: { id: string; text: string }[] },
): string {
  const list = ctx.criteria.map((c) => `- ${c.id}: ${c.text}`).join('\n');
  return `${header(ctx)}

The app is deployed and running at ${ctx.appUrl}.

## Your task

Verify each acceptance criterion against the running app:

${list}

Write \`${ACCEPTANCE_PATH}\`:

\`\`\`json
{ "criteria": [ { "id": "AC-1", "met": true, "evidence": "What you did and observed, or the test that proves it." } ] }
\`\`\`

Include every criterion listed above, in order.`;
}
