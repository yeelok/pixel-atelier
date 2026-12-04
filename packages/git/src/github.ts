import { Octokit } from '@octokit/rest';

import {
  MergeConflictError,
  parseRepoUrl,
  type GitProvider,
  type PullRequestInfo,
  type PullRequestInput,
  type PullRequestState,
  type RepoInfo,
} from './provider.js';

export type GitHubProviderOptions = {
  /** Owner-created token (NFR-014). Only the orchestrator holds it. */
  token: string;
  /** Account or organization that new repos are created under. */
  owner: string;
  /** Whether `owner` is an organization (repo creation uses a different endpoint). */
  ownerIsOrg?: boolean;
  /** For tests: a fetch implementation. */
  fetch?: typeof fetch;
  baseUrl?: string;
  /**
   * Waits before each new merge attempt when GitHub answers "Base branch was modified" (the
   * default branch moved while it merged). One more attempt than entries.
   */
  mergeRetryDelaysMs?: readonly number[];
};

const MERGE_RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

/** GitHub REST adapter (repo creation, pull requests). Git transport itself is SSH. */
export class GitHubProvider implements GitProvider {
  readonly id = 'github';
  private readonly octokit: Octokit;

  constructor(private readonly options: GitHubProviderOptions) {
    this.octokit = new Octokit({
      auth: options.token,
      userAgent: 'pixel-atelier',
      ...(options.baseUrl && { baseUrl: options.baseUrl }),
      ...(options.fetch && { request: { fetch: options.fetch } }),
    });
  }

  handles(repoUrl: string): boolean {
    return parseRepoUrl(repoUrl)?.host === 'github.com';
  }

  async createRepo(input: { name: string; description: string }): Promise<RepoInfo> {
    const params = {
      name: input.name,
      description: input.description.slice(0, 350),
      private: true,
      auto_init: false,
    };
    const res = this.options.ownerIsOrg
      ? await this.octokit.rest.repos.createInOrg({ org: this.options.owner, ...params })
      : await this.octokit.rest.repos.createForAuthenticatedUser(params);
    return {
      sshUrl: res.data.ssh_url,
      htmlUrl: res.data.html_url,
      defaultBranch: res.data.default_branch || 'main',
    };
  }

  async openPullRequest(input: PullRequestInput): Promise<PullRequestInfo> {
    const { owner, repo } = this.repo(input.repoUrl);
    const existing = await this.octokit.rest.pulls.list({
      owner,
      repo,
      head: `${owner}:${input.head}`,
      state: 'open',
    });
    const found = existing.data[0];
    if (found) {
      await this.octokit.rest.pulls.update({
        owner,
        repo,
        pull_number: found.number,
        title: input.title,
        body: input.body,
      });
      return { number: found.number, url: found.html_url };
    }
    const res = await this.octokit.rest.pulls.create({
      owner,
      repo,
      head: input.head,
      base: input.base,
      title: input.title,
      body: input.body,
    });
    return { number: res.data.number, url: res.data.html_url };
  }

  async mergePullRequest(input: { repoUrl: string; number: number; title: string }): Promise<void> {
    const { owner, repo } = this.repo(input.repoUrl);
    const delays = this.options.mergeRetryDelaysMs ?? MERGE_RETRY_DELAYS_MS;
    for (let attempt = 0; ; attempt++) {
      // Fresh state each time: an earlier attempt may have merged it after all.
      const pr = await this.octokit.rest.pulls.get({ owner, repo, pull_number: input.number });
      if (pr.data.merged) return;
      try {
        await this.octokit.rest.pulls.merge({
          owner,
          repo,
          pull_number: input.number,
          merge_method: 'squash',
          commit_title: input.title,
        });
        return;
      } catch (err) {
        const { status, message } = requestError(err);
        if (status === 405 && /merge conflict|not mergeable/i.test(message)) {
          throw new MergeConflictError(message, { cause: err });
        }
        const delay = delays[attempt];
        if (status !== 405 || !/base branch was modified/i.test(message) || delay === undefined) {
          throw err;
        }
        await sleep(delay);
      }
    }
  }

  async pullRequestState(input: { repoUrl: string; number: number }): Promise<PullRequestState> {
    const { owner, repo } = this.repo(input.repoUrl);
    const pr = await this.octokit.rest.pulls.get({ owner, repo, pull_number: input.number });
    if (pr.data.merged) return 'merged';
    return pr.data.state === 'open' ? 'open' : 'closed';
  }

  private repo(url: string): { owner: string; repo: string } {
    const p = parseRepoUrl(url);
    if (!p) throw new Error(`not a GitHub repo URL: ${url}`);
    return { owner: p.owner, repo: p.name };
  }
}

/** Status and GitHub's own message from an Octokit request error. */
function requestError(err: unknown): { status: number | null; message: string } {
  if (typeof err !== 'object' || err === null) return { status: null, message: String(err) };
  const e = err as { status?: unknown; message?: unknown; response?: { data?: unknown } };
  const data = e.response?.data;
  const fromBody =
    typeof data === 'object' &&
    data !== null &&
    'message' in data &&
    typeof data.message === 'string'
      ? data.message
      : null;
  return {
    status: typeof e.status === 'number' ? e.status : null,
    message: fromBody ?? (typeof e.message === 'string' ? e.message : ''),
  };
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}
