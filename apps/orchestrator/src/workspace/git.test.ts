import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GitService } from './git.js';

const ID = 'p1';
const BRANCH = 'pixel-atelier/app-1';

/**
 * The mirror against a local bare repo standing in for GitHub, with pull requests merged the
 * way GitHub squash-merges them.
 */
describe('GitService with a remote', () => {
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

  /** An agent commits a file in its workspace; the factory collects it into the mirror. */
  const work = async (file: string, text: string) => {
    await writeFile(join(ws, file), text);
    run(['add', '-A'], ws);
    run(['commit', '-qm', `feat: ${file}`], ws);
    return git.collect(ID, ws, BRANCH);
  };

  /** GitHub's squash merge: one new commit on main with the branch's content. */
  const squashMerge = () => {
    const tree = run(['rev-parse', `refs/heads/${BRANCH}^{tree}`], remote);
    const main = run(['rev-parse', 'refs/heads/main'], remote);
    const c = run(['commit-tree', tree, '-p', main, '-m', 'Squashed'], remote);
    run(['update-ref', 'refs/heads/main', c], remote);
    return c;
  };
  /** Someone else pushes a commit to main on the remote. */
  const pushToMain = async (file: string, text: string) => {
    const other = join(dir, `other-${file}`);
    run(['clone', '-q', '--branch', 'main', pathToFileURL(remote).href, other]);
    await writeFile(join(other, file), text);
    run(['add', '-A'], other);
    run(['commit', '-qm', `chore: ${file}`], other);
    run(['push', '-q', 'origin', 'main'], other);
    return run(['rev-parse', 'HEAD'], other);
  };
  const files = (ref: string, repo: string) =>
    run(['ls-tree', '--name-only', ref], repo).split('\n').sort();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pa-git-'));
    remote = join(dir, 'remote.git');
    run(['init', '-q', '--bare', '--initial-branch=main', remote]);
    git = new GitService({
      reposDir: join(dir, 'repos'),
      // Any key path turns remote operations on; a file:// remote never uses it.
      sshKeyFile: join(dir, 'key'),
      knownHostsFile: join(dir, 'known_hosts'),
      authorName: 'PixelAtelier',
      authorEmail: 'factory@pixel-atelier.local',
    });
    // A new app, as at Design: mirror with a first commit, the repo created and pushed.
    await git.ensureMirror(ID, { newRepoName: 'App' });
    await git.setRemote(ID, pathToFileURL(remote).href);
    await git.push(ID, ['main']);
    ws = join(dir, 'ws');
    await git.createWorkspace(ID, ws, BRANCH, 'main');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('brings the default branch up to date after a pull request is merged', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    const merged = squashMerge();
    await git.fetchRemote(ID, ['main']);
    // The deploy exports `main` from the mirror: it must be the merged app, not the first commit.
    expect(await git.tip(ID, 'main')).toBe(merged);
    expect(files('main', git.mirrorPath(ID))).toContain('app.js');
  });

  it('force-pushes a run branch whose history was rewritten', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    await git.fetchRemote(ID);
    const first = await git.tip(ID, BRANCH);
    const mirror = git.mirrorPath(ID);
    const other = run(['commit-tree', `${first}^{tree}`, '-p', 'main', '-m', 'redo'], mirror);
    run(['update-ref', `refs/heads/${BRANCH}`, other], mirror);
    await git.push(ID, [BRANCH], { force: true });
    expect(run(['rev-parse', `refs/heads/${BRANCH}`], remote)).toBe(other);
  });

  it('keeps a run branch the mirror has moved on when fetching only the default branch', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    const newer = await work('fix.js', 'v2');
    await git.fetchRemote(ID, ['main']);
    expect(await git.tip(ID, BRANCH)).toBe(newer);
  });

  it('carries a reworked branch over its squash-merged pull request', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    const merged = squashMerge();
    await git.fetchRemote(ID, ['main']);
    // The deploy failed; the engineer fixes it on the same branch, on top of the old history.
    await work('fix.js', 'v2');
    expect(await git.carryOver(ID, BRANCH, 'main', merged)).toBe('ok');
    const mirror = git.mirrorPath(ID);
    const tip = await git.tip(ID, BRANCH);
    expect(run(['rev-parse', `${tip}^`], mirror)).toBe(merged);
    // The next pull request holds only the fix.
    expect(run(['diff', '--name-only', merged, tip], mirror)).toBe('fix.js');
    await git.push(ID, [BRANCH], { force: true });
    expect(run(['merge-base', '--is-ancestor', merged, `refs/heads/${BRANCH}`], remote)).toBe('');
    // Carrying it over again changes nothing.
    expect(await git.carryOver(ID, BRANCH, 'main', merged)).toBe('ok');
    expect(await git.tip(ID, BRANCH)).toBe(tip);
  });

  it('reports nothing to merge, or a default branch that moved on', async () => {
    await work('app.js', 'v1');
    await git.push(ID, [BRANCH], { force: true });
    const merged = squashMerge();
    await git.fetchRemote(ID, ['main']);
    expect(await git.carryOver(ID, BRANCH, 'main', merged)).toBe('same');
    await work('fix.js', 'v2');
    // Someone else merged meanwhile: leave the branch alone and let the pull request show it.
    const before = await git.tip(ID, BRANCH);
    expect(await git.carryOver(ID, BRANCH, 'main', 'f'.repeat(40))).toBe('moved');
    expect(await git.tip(ID, BRANCH)).toBe(before);
  });

  it('brings a run branch up to date with a default branch that moved on', async () => {
    const own = await work('app.js', 'v1');
    const theirs = await pushToMain('other.js', 'x');
    await git.fetchRemote(ID, ['main']);
    expect(await git.updateBranch(ID, BRANCH, 'main')).toBe('ok');
    const mirror = git.mirrorPath(ID);
    const tip = await git.tip(ID, BRANCH);
    // Both histories are kept, so the pull request still shows only the run's own work.
    expect(run(['rev-parse', `${tip}^1`, `${tip}^2`], mirror).split('\n')).toEqual([own, theirs]);
    expect(files(tip, mirror)).toEqual(expect.arrayContaining(['app.js', 'other.js']));
    expect(run(['diff', '--name-only', theirs, tip], mirror)).toBe('app.js');
    // Already up to date: nothing changes.
    expect(await git.updateBranch(ID, BRANCH, 'main')).toBe('ok');
    expect(await git.tip(ID, BRANCH)).toBe(tip);
  });

  it('leaves a run branch alone when it really conflicts with the default branch', async () => {
    const own = await work('README.md', 'ours\n');
    await pushToMain('README.md', 'theirs\n');
    await git.fetchRemote(ID, ['main']);
    expect(await git.updateBranch(ID, BRANCH, 'main')).toBe('conflict');
    expect(await git.tip(ID, BRANCH)).toBe(own);
  });
});
