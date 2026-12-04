import { execFile } from 'node:child_process';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export type GitServiceOptions = {
  /** Where the orchestrator keeps its trusted bare repo per project. */
  reposDir: string;
  /** Private key for the git service (NFR-013). Null: no remote operations. */
  sshKeyFile: string | null;
  knownHostsFile: string;
  authorName: string;
  authorEmail: string;
};

/**
 * Git operations the orchestrator performs itself, only ever on repositories it controls (bare
 * mirrors under `reposDir`). Agent workspaces are untrusted: their `.git/config` could define
 * hooks, fsmonitor commands or filters, so the orchestrator never runs git *inside* them. Work
 * moves out of a workspace by fetching it into the trusted mirror over the `file://` transport,
 * which doesn't honour the source repo's hooks or config-defined commands.
 */
export class GitService {
  constructor(private readonly options: GitServiceOptions) {}

  mirrorPath(projectId: string): string {
    return join(this.options.reposDir, `${projectId}.git`);
  }

  /** Base environment: no system/global config, no prompts, hooks disabled. */
  private env(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: this.options.reposDir,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: this.options.authorName,
      GIT_AUTHOR_EMAIL: this.options.authorEmail,
      GIT_COMMITTER_NAME: this.options.authorName,
      GIT_COMMITTER_EMAIL: this.options.authorEmail,
      // Workspaces are owned by the runner user, not us.
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'safe.directory',
      GIT_CONFIG_VALUE_0: '*',
      GIT_CONFIG_KEY_1: 'core.hooksPath',
      GIT_CONFIG_VALUE_1: '/dev/null',
    };
    if (this.options.sshKeyFile) {
      env.GIT_SSH_COMMAND = [
        'ssh',
        '-i',
        shellQuote(this.options.sshKeyFile),
        '-o IdentitiesOnly=yes',
        '-o StrictHostKeyChecking=accept-new',
        `-o UserKnownHostsFile=${shellQuote(this.options.knownHostsFile)}`,
        '-o BatchMode=yes',
      ].join(' ');
    }
    return env;
  }

  async git(args: string[], cwd?: string): Promise<string> {
    try {
      const { stdout } = await exec('git', args, {
        cwd: cwd ?? this.options.reposDir,
        env: this.env(),
        maxBuffer: 20_000_000,
      });
      return stdout.trim();
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      throw new Error(`git ${args[0] ?? ''} failed: ${(e.stderr ?? e.message).trim()}`, {
        cause: err,
      });
    }
  }

  get canUseRemote(): boolean {
    return this.options.sshKeyFile !== null;
  }

  private async exists(path: string): Promise<boolean> {
    return stat(path).then(
      () => true,
      () => false,
    );
  }

  /** Whether the factory already has a copy of the project's code. */
  async hasMirror(projectId: string): Promise<boolean> {
    return this.exists(join(this.mirrorPath(projectId), 'HEAD'));
  }

  /** Create the project's mirror: a clone of the remote, or a new repo with one commit. */
  async ensureMirror(
    projectId: string,
    source: { remoteUrl: string; defaultBranch: string } | { newRepoName: string },
  ): Promise<void> {
    const mirror = this.mirrorPath(projectId);
    if (await this.exists(join(mirror, 'HEAD'))) return;
    await mkdir(this.options.reposDir, { recursive: true });
    if ('remoteUrl' in source) {
      await this.git(['clone', '--bare', '--no-tags', source.remoteUrl, mirror]);
      await this.git(['-C', mirror, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/heads/*']);
      return;
    }
    // New app: an initial commit on main so every run has a base to branch from and diff against.
    await this.git(['init', '--bare', '--initial-branch=main', mirror]);
    const seed = `${mirror}-seed`;
    await this.git(['init', '--initial-branch=main', seed]);
    await writeFile(join(seed, 'README.md'), `# ${source.newRepoName}\n\nBuilt by PixelAtelier.\n`);
    await writeFile(
      join(seed, '.gitignore'),
      'node_modules/\n.pixel-atelier/\n.env\n.env.*\ncoverage/\ndist/\n.next/\n',
    );
    await this.git(['-C', seed, 'add', '-A']);
    await this.git(['-C', seed, 'commit', '-m', 'chore: start project']);
    await this.git(['-C', seed, 'push', mirror, 'main']);
    await rm(seed, { recursive: true, force: true });
  }

  /**
   * Update the mirror's branches from the remote, e.g. the default branch after a pull request
   * was merged on GitHub. The refspec is explicit: a mirror made for a new app has the default
   * `refs/remotes/origin/*` mapping, which would leave its own `main` behind. No `--prune`: run
   * branches that live only in the mirror so far must survive. Pass `branches` to update only
   * those, so a run branch the mirror has moved on (not yet pushed) isn't reset to the remote's.
   */
  async fetchRemote(projectId: string, branches?: string[]): Promise<void> {
    const specs = branches
      ? branches.map((b) => `+refs/heads/${b}:refs/heads/${b}`)
      : ['+refs/heads/*:refs/heads/*'];
    await this.git(['-C', this.mirrorPath(projectId), 'fetch', '--no-tags', 'origin', ...specs]);
  }

  /** The commit a branch points at in the mirror. */
  async tip(projectId: string, branch: string): Promise<string> {
    return this.git(['-C', this.mirrorPath(projectId), 'rev-parse', `refs/heads/${branch}`]);
  }

  /**
   * Put a run branch back on top of the default branch after its earlier pull request was
   * squash-merged. The squash commit has the same content as the branch had then, but not its
   * history, so a later pull request from the old history would conflict with itself. The new
   * commit has the branch's current content with `target` as its parent, so the pull request
   * shows only what changed since the merge.
   *
   * `mergedAt` is the commit `target` pointed at right after that merge. If `target` has moved
   * on since (someone else merged), nothing is rewritten and the pull request shows the conflict.
   * Returns 'same' when the branch has nothing new to merge.
   */
  async carryOver(
    projectId: string,
    branch: string,
    target: string,
    mergedAt: string,
  ): Promise<'ok' | 'same' | 'moved'> {
    const mirror = this.mirrorPath(projectId);
    const main = await this.tip(projectId, target);
    const head = await this.tip(projectId, branch);
    const tree = (ref: string) => this.git(['-C', mirror, 'rev-parse', `${ref}^{tree}`]);
    if ((await tree(head)) === (await tree(main))) return 'same';
    try {
      await this.git(['-C', mirror, 'merge-base', '--is-ancestor', main, head]);
      return 'ok';
    } catch {
      // Not on top of `target`: rebuild it below.
    }
    if (main !== mergedAt) return 'moved';
    const message = await this.git(['-C', mirror, 'log', '-1', '--format=%B', head]);
    const commit = await this.git([
      '-C',
      mirror,
      'commit-tree',
      await tree(head),
      '-p',
      main,
      '-m',
      message || 'chore: rework',
    ]);
    await this.git(['-C', mirror, 'update-ref', `refs/heads/${branch}`, commit]);
    return 'ok';
  }

  /**
   * Merge `target` into a run branch inside the mirror (no worktree), so a pull request that
   * GitHub found conflicting can be merged once `target` has moved on. A merge commit keeps the
   * branch's own history, so the pull request still shows only the run's work. Returns
   * 'conflict', leaving the branch alone, when both sides changed the same lines.
   */
  async updateBranch(
    projectId: string,
    branch: string,
    target: string,
  ): Promise<'ok' | 'conflict'> {
    const mirror = this.mirrorPath(projectId);
    const main = await this.tip(projectId, target);
    const head = await this.tip(projectId, branch);
    try {
      await this.git(['-C', mirror, 'merge-base', '--is-ancestor', main, head]);
      return 'ok';
    } catch {
      // Behind `target`: merge it in below.
    }
    let tree: string;
    try {
      // Needs git 2.38+. Exit code 1 means conflicts; the first line is still the tree.
      tree =
        (
          await this.git(['-C', mirror, 'merge-tree', '--write-tree', '--no-messages', head, main])
        ).split('\n')[0] ?? '';
    } catch (err) {
      if ((err as { cause?: { code?: unknown } }).cause?.code === 1) return 'conflict';
      throw err;
    }
    const commit = await this.git([
      '-C',
      mirror,
      'commit-tree',
      tree,
      '-p',
      head,
      '-p',
      main,
      '-m',
      `Merge ${target} into ${branch}`,
    ]);
    // Only if nothing else moved the branch meanwhile.
    await this.git(['-C', mirror, 'update-ref', `refs/heads/${branch}`, commit, head]);
    return 'ok';
  }

  /**
   * Create a run workspace: clone the trusted mirror and create the run branch from `base`.
   * Returns the base commit.
   */
  async createWorkspace(
    projectId: string,
    workspaceDir: string,
    branch: string,
    base: string,
  ): Promise<string> {
    await mkdir(workspaceDir, { recursive: true });
    await this.git([
      'clone',
      '--no-tags',
      '--branch',
      base,
      pathToFileURL(this.mirrorPath(projectId)).href,
      workspaceDir,
    ]);
    await this.git(['-C', workspaceDir, 'checkout', '-b', branch]);
    await this.git(['-C', workspaceDir, 'config', 'user.name', this.options.authorName]);
    await this.git(['-C', workspaceDir, 'config', 'user.email', this.options.authorEmail]);
    await writeFile(
      join(workspaceDir, '.git', 'info', 'exclude'),
      '.pixel-atelier/\nnode_modules/\n',
    );
    return this.git(['-C', workspaceDir, 'rev-parse', 'HEAD']);
  }

  /**
   * Copy the run branch out of the (untrusted) workspace into the trusted mirror.
   * Returns the new tip commit.
   */
  async collect(projectId: string, workspaceDir: string, branch: string): Promise<string> {
    const mirror = this.mirrorPath(projectId);
    await this.git([
      '-C',
      mirror,
      '-c',
      'protocol.file.allow=always',
      'fetch',
      '--no-tags',
      '--no-recurse-submodules',
      pathToFileURL(workspaceDir).href,
      `+refs/heads/${branch}:refs/heads/${branch}`,
    ]);
    return this.git(['-C', mirror, 'rev-parse', `refs/heads/${branch}`]);
  }

  async setRemote(projectId: string, remoteUrl: string): Promise<void> {
    const mirror = this.mirrorPath(projectId);
    const remotes = await this.git(['-C', mirror, 'remote']);
    if (remotes.split('\n').includes('origin')) {
      await this.git(['-C', mirror, 'remote', 'set-url', 'origin', remoteUrl]);
    } else {
      await this.git(['-C', mirror, 'remote', 'add', 'origin', remoteUrl]);
    }
  }

  /**
   * Push branches from the mirror to the remote over SSH. `force` is for run branches, which only
   * the factory writes: a plain force push, since `--force-with-lease` compares against the
   * mirror's own branches (it fetches into `refs/heads/*`) and so would refuse every update.
   */
  async push(projectId: string, refs: string[], opts: { force?: boolean } = {}): Promise<void> {
    if (!this.canUseRemote) throw new Error('no SSH key configured for the git service');
    const args = ['-C', this.mirrorPath(projectId), 'push', 'origin'];
    if (opts.force) args.push('--force');
    await this.git([...args, ...refs.map((r) => `refs/heads/${r}:refs/heads/${r}`)]);
  }

  /** Export a commit's tree into a directory (for deploys). */
  async export(projectId: string, ref: string, targetDir: string): Promise<string> {
    const mirror = this.mirrorPath(projectId);
    const sha = await this.git(['-C', mirror, 'rev-parse', ref]);
    await rm(targetDir, { recursive: true, force: true });
    await mkdir(targetDir, { recursive: true });
    await this.git(['clone', '--no-tags', pathToFileURL(mirror).href, targetDir]);
    await this.git(['-C', targetDir, 'checkout', '--detach', sha]);
    return sha;
  }

  /**
   * Fast-forward `target` to `source` inside the mirror (a merge without a pull request).
   * Returns false if `target` has moved on and a real merge would be needed.
   */
  async fastForward(projectId: string, target: string, source: string): Promise<boolean> {
    const mirror = this.mirrorPath(projectId);
    const sha = await this.git(['-C', mirror, 'rev-parse', `refs/heads/${source}`]);
    try {
      await this.git(['-C', mirror, 'merge-base', '--is-ancestor', `refs/heads/${target}`, sha]);
    } catch {
      return false;
    }
    await this.git(['-C', mirror, 'update-ref', `refs/heads/${target}`, sha]);
    return true;
  }

  /** Files changed between two commits, optionally under a path. */
  async changedFiles(
    projectId: string,
    base: string,
    head: string,
    path?: string,
  ): Promise<string[]> {
    const args = [
      '-C',
      this.mirrorPath(projectId),
      'diff',
      '--name-only',
      '--no-renames',
      base,
      head,
    ];
    if (path) args.push('--', path);
    const out = await this.git(args);
    return out ? out.split('\n') : [];
  }

  /** A file's content at a commit in the mirror (trusted copy). */
  async show(projectId: string, ref: string, path: string): Promise<string | null> {
    try {
      return await this.git(['-C', this.mirrorPath(projectId), 'show', `${ref}:${path}`]);
    } catch {
      return null;
    }
  }

  async diff(projectId: string, base: string, head: string): Promise<string> {
    return this.git([
      '-C',
      this.mirrorPath(projectId),
      'diff',
      '--no-color',
      '--no-ext-diff',
      `${base}...${head}`,
    ]);
  }
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
