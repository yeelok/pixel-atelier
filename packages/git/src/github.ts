import { Octokit } from '@octokit/rest';

import {
  parseRepoUrl,
  type GitProvider,
  type PullRequestInfo,
  type PullRequestInput,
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
};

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
    await this.octokit.rest.pulls.merge({
      owner,
      repo,
      pull_number: input.number,
      merge_method: 'squash',
      commit_title: input.title,
    });
  }

  private repo(url: string): { owner: string; repo: string } {
    const p = parseRepoUrl(url);
    if (!p) throw new Error(`not a GitHub repo URL: ${url}`);
    return { owner: p.owner, repo: p.name };
  }
}
