import { MergeConflictError, type GitProvider, type PullRequestInfo } from '@pixel-atelier/git';

import type { GitService } from '../workspace/git.js';

export type MergeDeps = {
  git: Pick<GitService, 'fetchRemote' | 'updateBranch' | 'push'>;
  provider: Pick<GitProvider, 'mergePullRequest'>;
};

export type MergeInput = {
  projectId: string;
  repoUrl: string;
  branch: string;
  target: string;
  pr: PullRequestInfo;
  title: string;
};

/**
 * Merge a run's pull request. If the hosted service refuses because it conflicts with `target`
 * (which moved on since the branch was pushed), bring the branch up to date with `target` in the
 * trusted mirror, push it, and try once more. When that can't help, the result says why, for
 * the run to pause on. Other failures are thrown.
 */
export async function mergeWithConflictRecovery(
  deps: MergeDeps,
  o: MergeInput,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { git, provider } = deps;
  const merge = () =>
    provider.mergePullRequest({ repoUrl: o.repoUrl, number: o.pr.number, title: o.title }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof MergeConflictError) return false;
        throw err;
      },
    );
  if (await merge()) return { ok: true };

  await git.fetchRemote(o.projectId, [o.target]);
  if ((await git.updateBranch(o.projectId, o.branch, o.target)) === 'ok') {
    await git.push(o.projectId, [o.branch], { force: true });
    if (await merge()) return { ok: true };
  }
  return {
    ok: false,
    reason:
      `Pull request #${String(o.pr.number)} conflicts with ${o.target}: both changed the same ` +
      `lines, so the factory could not merge it. Resolve the conflicts and merge it on GitHub ` +
      `(${o.pr.url}), then Resume to deploy.`,
  };
}
