import { describe, expect, it } from 'vitest';

import { GitHubProvider, MergeConflictError, parseRepoUrl } from './index.js';

type Call = { method: string; path: string; body: unknown; auth: string | null };

/** A non-2xx answer from a fake route. */
class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}

/** A fake GitHub API: records calls and answers from a route table. */
function fakeGitHub(routes: Record<string, (body: unknown) => unknown>) {
  const calls: Call[] = [];
  const fetchImpl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const method = (init?.method ?? 'GET').toUpperCase();
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    const headers = new Headers(init?.headers);
    calls.push({
      method,
      path: url.pathname + url.search,
      body,
      auth: headers.get('authorization'),
    });
    const key = `${method} ${url.pathname}`;
    const handler = routes[key];
    if (!handler) return Promise.resolve(new Response('{"message":"Not Found"}', { status: 404 }));
    const out = handler(body);
    const reply = out instanceof Reply ? out : new Reply(method === 'POST' ? 201 : 200, out);
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { calls, fetch: fetchImpl };
}

describe('parseRepoUrl', () => {
  it('handles scp, ssh and https forms', () => {
    expect(parseRepoUrl('git@github.com:me/shop.git')).toEqual({
      host: 'github.com',
      owner: 'me',
      name: 'shop',
    });
    expect(parseRepoUrl('ssh://git@github.com/me/shop.git')).toEqual({
      host: 'github.com',
      owner: 'me',
      name: 'shop',
    });
    expect(parseRepoUrl('https://github.com/me/shop')).toEqual({
      host: 'github.com',
      owner: 'me',
      name: 'shop',
    });
    expect(parseRepoUrl('git@bitbucket.org:team/app.git')?.host).toBe('bitbucket.org');
    expect(parseRepoUrl('not a url')).toBeNull();
  });
});

describe('GitHubProvider', () => {
  it('creates a private repo for the user', async () => {
    const gh = fakeGitHub({
      'POST /user/repos': () => ({
        ssh_url: 'git@github.com:me/todo.git',
        html_url: 'https://github.com/me/todo',
        default_branch: 'main',
      }),
    });
    const p = new GitHubProvider({ token: 'test-token', owner: 'me', fetch: gh.fetch });
    const repo = await p.createRepo({ name: 'todo', description: 'A todo app' });
    expect(repo.sshUrl).toBe('git@github.com:me/todo.git');
    expect(gh.calls[0]).toMatchObject({
      method: 'POST',
      path: '/user/repos',
      body: { name: 'todo', private: true },
      auth: 'token test-token',
    });
  });

  it('creates org repos through the org endpoint', async () => {
    const gh = fakeGitHub({
      'POST /orgs/acme/repos': () => ({ ssh_url: 'x', html_url: 'y', default_branch: 'main' }),
    });
    const p = new GitHubProvider({ token: 't', owner: 'acme', ownerIsOrg: true, fetch: gh.fetch });
    await p.createRepo({ name: 'todo', description: '' });
    expect(gh.calls[0]?.path).toBe('/orgs/acme/repos');
  });

  it('opens a PR, or updates the open one for the branch', async () => {
    let open: unknown[] = [];
    const gh = fakeGitHub({
      'GET /repos/me/shop/pulls': () => open,
      'POST /repos/me/shop/pulls': () => ({
        number: 7,
        html_url: 'https://github.com/me/shop/pull/7',
      }),
      'PATCH /repos/me/shop/pulls/7': () => ({ number: 7 }),
    });
    const p = new GitHubProvider({ token: 't', owner: 'me', fetch: gh.fetch });
    const input = {
      repoUrl: 'git@github.com:me/shop.git',
      head: 'pixel-atelier/search',
      base: 'main',
      title: 'Add search',
      body: 'Spec: ...',
    };
    expect(await p.openPullRequest(input)).toEqual({
      number: 7,
      url: 'https://github.com/me/shop/pull/7',
    });
    expect(gh.calls[0]?.path).toContain('head=me%3Apixel-atelier%2Fsearch');

    open = [{ number: 7, html_url: 'https://github.com/me/shop/pull/7' }];
    await p.openPullRequest({ ...input, title: 'Add search v2' });
    expect(gh.calls.at(-1)).toMatchObject({ method: 'PATCH', body: { title: 'Add search v2' } });
  });

  const REPO = 'git@github.com:me/shop.git';
  const MERGE = 'PUT /repos/me/shop/pulls/7/merge';
  const merges = (calls: Call[]) => calls.filter((c) => `${c.method} ${c.path}` === MERGE);
  const BASE_MODIFIED = new Reply(405, {
    message: 'Base branch was modified. Review and try the merge again.',
  });
  const openPr = () => ({ number: 7, merged: false, mergeable: true, state: 'open' });

  it('squash-merges', async () => {
    const gh = fakeGitHub({
      'GET /repos/me/shop/pulls/7': openPr,
      [MERGE]: () => ({ merged: true }),
    });
    const p = new GitHubProvider({ token: 't', owner: 'me', fetch: gh.fetch });
    await p.mergePullRequest({ repoUrl: REPO, number: 7, title: 'Add search' });
    expect(merges(gh.calls)).toHaveLength(1);
    expect(merges(gh.calls)[0]?.body).toMatchObject({
      merge_method: 'squash',
      commit_title: 'Add search',
    });
  });

  it('retries the merge when the base branch was modified meanwhile', async () => {
    let refused = 2;
    const gh = fakeGitHub({
      'GET /repos/me/shop/pulls/7': openPr,
      [MERGE]: () => (refused-- > 0 ? BASE_MODIFIED : { merged: true }),
    });
    const p = new GitHubProvider({
      token: 't',
      owner: 'me',
      fetch: gh.fetch,
      mergeRetryDelaysMs: [0, 0, 0],
    });
    await p.mergePullRequest({ repoUrl: REPO, number: 7, title: 'Add search' });
    expect(merges(gh.calls)).toHaveLength(3);
    // The pull request is fetched again before every attempt.
    expect(gh.calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET', 'PUT', 'GET', 'PUT']);
  });

  it('gives up after a few attempts if the base branch keeps moving', async () => {
    const gh = fakeGitHub({ 'GET /repos/me/shop/pulls/7': openPr, [MERGE]: () => BASE_MODIFIED });
    const p = new GitHubProvider({
      token: 't',
      owner: 'me',
      fetch: gh.fetch,
      mergeRetryDelaysMs: [0, 0, 0],
    });
    await expect(
      p.mergePullRequest({ repoUrl: REPO, number: 7, title: 'Add search' }),
    ).rejects.toThrow(/Base branch was modified/);
    expect(merges(gh.calls)).toHaveLength(4);
  });

  it('stops retrying once a retry finds the pull request already merged', async () => {
    let merged = false;
    const gh = fakeGitHub({
      'GET /repos/me/shop/pulls/7': () => ({
        ...openPr(),
        merged,
        state: merged ? 'closed' : 'open',
      }),
      [MERGE]: () => {
        // GitHub merged it, but the answer was lost; the next attempt sees it merged.
        merged = true;
        return BASE_MODIFIED;
      },
    });
    const p = new GitHubProvider({
      token: 't',
      owner: 'me',
      fetch: gh.fetch,
      mergeRetryDelaysMs: [0, 0, 0],
    });
    await p.mergePullRequest({ repoUrl: REPO, number: 7, title: 'Add search' });
    expect(merges(gh.calls)).toHaveLength(1);
  });

  it('reports merge conflicts without retrying', async () => {
    for (const message of ['Pull Request is not mergeable', 'Pull Request has merge conflicts']) {
      const gh = fakeGitHub({
        'GET /repos/me/shop/pulls/7': () => ({ ...openPr(), mergeable: false }),
        [MERGE]: () => new Reply(405, { message }),
      });
      const p = new GitHubProvider({
        token: 't',
        owner: 'me',
        fetch: gh.fetch,
        mergeRetryDelaysMs: [0, 0, 0],
      });
      const err: unknown = await p
        .mergePullRequest({ repoUrl: REPO, number: 7, title: 'Add search' })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MergeConflictError);
      expect((err as Error).message).toContain(message);
      expect(merges(gh.calls)).toHaveLength(1);
    }
  });

  it('tells whether a pull request is open, merged or closed', async () => {
    let pr = { number: 7, state: 'open', merged: false };
    const gh = fakeGitHub({ 'GET /repos/me/shop/pulls/7': () => pr });
    const p = new GitHubProvider({ token: 't', owner: 'me', fetch: gh.fetch });
    const ask = () => p.pullRequestState({ repoUrl: REPO, number: 7 });
    expect(await ask()).toBe('open');
    pr = { number: 7, state: 'closed', merged: true };
    expect(await ask()).toBe('merged');
    pr = { number: 7, state: 'closed', merged: false };
    expect(await ask()).toBe('closed');
  });

  it('only handles github.com remotes', () => {
    const p = new GitHubProvider({ token: 't', owner: 'me' });
    expect(p.handles('git@github.com:me/a.git')).toBe(true);
    expect(p.handles('git@bitbucket.org:me/a.git')).toBe(false);
  });
});
