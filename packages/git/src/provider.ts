/**
 * A hosted git service for generated apps (NFR-003). GitHub is the default adapter; others
 * (e.g. Bitbucket) implement the same interface. Only the orchestrator holds credentials
 * (NFR-013, NFR-014).
 */
export interface GitProvider {
  /** Short id stored on projects, e.g. "github". */
  readonly id: string;
  /** Create a private repository and return its SSH clone URL. */
  createRepo(input: { name: string; description: string }): Promise<RepoInfo>;
  /** Open a pull request (or return the existing open one for the branch). */
  openPullRequest(input: PullRequestInput): Promise<PullRequestInfo>;
  /**
   * Merge a pull request. Retries briefly when the default branch moved during the merge.
   * Throws {@link MergeConflictError} when the pull request conflicts with its base.
   */
  mergePullRequest(input: { repoUrl: string; number: number; title: string }): Promise<void>;
  /** Whether a pull request is still open, was merged, or was closed without merging. */
  pullRequestState(input: { repoUrl: string; number: number }): Promise<PullRequestState>;
  /** Whether this provider serves a given remote URL. */
  handles(repoUrl: string): boolean;
}

export type RepoInfo = {
  /** SSH clone URL, e.g. git@github.com:owner/name.git */
  sshUrl: string;
  /** Web page for the repo. */
  htmlUrl: string;
  defaultBranch: string;
};

export type PullRequestInput = {
  repoUrl: string;
  head: string;
  base: string;
  title: string;
  body: string;
};

export type PullRequestInfo = { number: number; url: string };

export type PullRequestState = 'open' | 'merged' | 'closed';

/** Parse `git@github.com:owner/name.git`, `ssh://git@github.com/owner/name.git` or https URLs. */
export function parseRepoUrl(url: string): { host: string; owner: string; name: string } | null {
  const scp = /^[\w.-]+@([\w.-]+):([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
  const full =
    /^(?:ssh|https?|git):\/\/(?:[\w.-]+@)?([\w.-]+)(?::\d+)?\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
      url,
    );
  const m = scp ?? full;
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return { host: m[1].toLowerCase(), owner: m[2], name: m[3] };
}

/** The pull request can't be merged because it conflicts with its base branch. */
export class MergeConflictError extends Error {
  override readonly name = 'MergeConflictError';
}
