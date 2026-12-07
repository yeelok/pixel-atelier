/**
 * File conventions shared by agents (who write these files) and the orchestrator (which reads
 * them). Paths are relative to the repo root in the run's workspace.
 */

/** Per-run documents, committed to the repo so the history explains each change. */
export const runDocsDir = (runId: string) => `docs/runs/${runId}`;
export const specPath = (runId: string) => `${runDocsDir(runId)}/spec.md`;
export const designPath = (runId: string) => `${runDocsDir(runId)}/design.md`;
export const tasksPath = (runId: string) => `${runDocsDir(runId)}/tasks.md`;

/** How the factory installs, tests, builds and starts the app. Written by the Architect. */
export const MANIFEST_PATH = 'pixel-atelier.json';

/** Scratch output for the orchestrator. Never committed (added to .git/info/exclude). */
export const SCRATCH_DIR = '.pixel-atelier';
export const TEST_REPORT_PATH = `${SCRATCH_DIR}/test-results.json`;
export const REVIEW_PATH = `${SCRATCH_DIR}/review.json`;
/** Browser and HTTP checks for each acceptance criterion. Written by QA, run by the factory. */
export const QA_PLAN_PATH = `${SCRATCH_DIR}/qa-plan.json`;
/**
 * The PM's questions for the owner (FR-033, ADR-0011). Written instead of the spec when the PM
 * needs answers first; pictures for them go in QUESTIONS_DIR.
 */
export const QUESTIONS_PATH = `${SCRATCH_DIR}/questions.json`;
export const QUESTIONS_DIR = `${SCRATCH_DIR}/questions`;
/** Whether the owner needs to look at this stage's work: `{ "askOwner": bool, "reasons": [] }`. */
export const GATE_CHECK_PATH = `${SCRATCH_DIR}/gate-check.json`;
/** Istanbul json-summary, if the project measures coverage. */
export const COVERAGE_SUMMARY_PATH = 'coverage/coverage-summary.json';

/** Acceptance criteria lines in a spec look like `- [ ] AC-3: Users can ...`. */
export const ACCEPTANCE_CRITERION = /^\s*[-*]\s*\[[ xX]\]\s*(AC-\d+)\s*[:.-]\s*(.+)$/;

export type AcceptanceCriterion = { id: string; text: string };

export function parseAcceptanceCriteria(specMarkdown: string): AcceptanceCriterion[] {
  const out: AcceptanceCriterion[] = [];
  for (const line of specMarkdown.split('\n')) {
    const m = ACCEPTANCE_CRITERION.exec(line);
    if (m?.[1] && m[2]) out.push({ id: m[1], text: m[2].trim() });
  }
  return out;
}
