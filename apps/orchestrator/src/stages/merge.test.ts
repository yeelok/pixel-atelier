import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { MergeConflictError } from '@pixel-atelier/git';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GitService } from '../workspace/git.js';
import { mergeWithConflictRecovery } from './merge.js';

const ID = 'p1';
const BRANCH = 'pixel-atelier/app-1';
const PR = { number: 7, url: 'https://github.com/me/app/pull/7' };

/**
 * The deploy's pull request merge against a local bare repo standing in for GitHub, with a
 * fake provider that refuses merges the way GitHub does when the pull request conflicts.
 */
describe('mergeWithConflictRecovery', () => {
  let dir: string;
  let git: GitService;
  let remote: string;
  let ws: string;

  const run = (args: string[], cwd = dir) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
    }).trim();

  const work = async (file: string, text: string) => {
    await writeFile(join(ws, file), text);
    run(['add', '-A'], ws);
    run(['commit', '-qm', `feat: ${file}`], ws);
    return git.collect(ID, ws, BRANCH);
  };

  const pushToMain = async (file: string, text: string) => {
    const other = join(dir, `other-${file}`);
    run(['clone', '-q', '--branch', 'main', pathToFileURL(remote).href, other]);
    await writeFile(join(other, file), text);
    run(['add', '-A'], other);
    run(['commit', '-qm', `chore: ${file}`], other);
    run(['push', '-q', 'origin', 'main'], other);
    return run(['rev-parse', 'HEAD'], other);
  };

  const remoteBranchHasMain = () => {
    try {
      run(['merge-base', '--is-ancestor', 'refs/heads/main', `refs/heads/${BRANCH}`], remote);
      return true;
    } catch {
      return false;
    }
  };

  /** Like GitHub: the pull request conflicts while the pushed branch is behind main. */
  const provider = (opts: { alwaysConflict?: boolean } = {}) => {
    const attempts: boolean[] = [];
    return {
      attempts,
      mergePullRequest: () => {
        const upToDate = remoteBranchHasMain();
        attempts.push(upToDate);
        if (opts.alwaysConflict || !upToDate) {
          return Promise.reject(new MergeConflictError('Pull Request is not mergeable'));
        }
        return Promise.resolve();
      },
    };
  };

  const input = {
    projectId: ID,
    repoUrl: 'git@github.com:me/app.git',
    branch: BRANCH,
    target: 'main',
    pr: PR,
    title: 'App',
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pa-merge-'));
    remote = join(dir, 'remote.git');
    run(['init', '-q', '--bare', '--initial-branch=main', remote]);
    git = new GitService({
      reposDir: join(dir, 'repos'),
      sshKeyFile: join(dir, 'key'),
      knownHostsFile: join(dir, 'known_hosts'),
      authorName: 'PixelAtelier',
      authorEmail: 'factory@pixel-atelier.local',
    });
    await git.ensureMirror(ID, { newRepoName: 'App' });
    await git.setRemote(ID, pathToFileURL(remote).href);
    await git.push(ID, ['main']);
    ws = join(dir, 'ws');
    await git.createWorkspace(ID, ws, BRANCH, 'main');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('merges straight away when nothing conflicts', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    const gh = provider();
    expect(await mergeWithConflictRecovery({ git, provider: gh }, input)).toEqual({ ok: true });
    expect(gh.attempts).toEqual([true]);
  });

  it('brings the branch up to date with main and merges again', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    await pushToMain('other.js', 'x');
    const gh = provider();
    expect(await mergeWithConflictRecovery({ git, provider: gh }, input)).toEqual({ ok: true });
    // Refused first; the second attempt saw the updated branch on the remote.
    expect(gh.attempts).toEqual([false, true]);
    const files = run(['ls-tree', '--name-only', `refs/heads/${BRANCH}`], remote).split('\n');
    expect(files).toEqual(expect.arrayContaining(['app.js', 'other.js']));
  });

  it('pauses with a clear message when the same lines changed on main', async () => {
    const own = await work('README.md', 'ours\n');
    await git.push(ID, [BRANCH], { force: true });
    await pushToMain('README.md', 'theirs\n');
    const gh = provider();
    const result = await mergeWithConflictRecovery({ git, provider: gh }, input);
    if (result.ok) throw new Error('expected a conflict');
    expect(result.reason).toContain('conflicts with main');
    expect(result.reason).toContain(PR.url);
    expect(result.reason).toContain('then Resume');
    expect(gh.attempts).toEqual([false]);
    // The branch is left as it was.
    expect(run(['rev-parse', `refs/heads/${BRANCH}`], remote)).toBe(own);
  });

  it('tries only once more, then pauses', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    await pushToMain('other.js', 'x');
    const gh = provider({ alwaysConflict: true });
    const result = await mergeWithConflictRecovery({ git, provider: gh }, input);
    expect(result.ok).toBe(false);
    expect(gh.attempts).toHaveLength(2);
  });

  it('passes other merge failures on', async () => {
    await work('app.js', 'v1');
    const gh = { mergePullRequest: () => Promise.reject(new Error('Bad credentials')) };
    await expect(mergeWithConflictRecovery({ git, provider: gh }, input)).rejects.toThrow(
      'Bad credentials',
    );
  });
});
