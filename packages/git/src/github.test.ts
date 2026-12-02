import { describe, expect, it } from 'vitest';

import { GitHubProvider, parseRepoUrl } from './index.js';

type Call = { method: string; path: string; body: unknown; auth: string | null };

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
    return Promise.resolve(
      new Response(JSON.stringify(handler(body)), {
        status: method === 'POST' ? 201 : 200,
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

  it('squash-merges', async () => {
    const gh = fakeGitHub({ 'PUT /repos/me/shop/pulls/7/merge': () => ({ merged: true }) });
    const p = new GitHubProvider({ token: 't', owner: 'me', fetch: gh.fetch });
    await p.mergePullRequest({
      repoUrl: 'git@github.com:me/shop.git',
      number: 7,
      title: 'Add search',
    });
    expect(gh.calls[0]?.body).toMatchObject({ merge_method: 'squash', commit_title: 'Add search' });
  });

  it('only handles github.com remotes', () => {
    const p = new GitHubProvider({ token: 't', owner: 'me' });
    expect(p.handles('git@github.com:me/a.git')).toBe(true);
    expect(p.handles('git@bitbucket.org:me/a.git')).toBe(false);
  });
});
