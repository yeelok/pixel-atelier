import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

/**
 * Read a file an agent wrote, without following symlinks out of the workspace. Agents are
 * untrusted: a symlink like `.pixel-atelier/review.json -> /keys/id_ed25519` must never make the
 * orchestrator read (and show, or feed back into a prompt) a secret.
 *
 * Returns null if the file is missing, not a regular file, outside the workspace, or too large.
 */
export async function readWorkspaceFile(
  workspaceDir: string,
  relPath: string,
  maxBytes = 2_000_000,
): Promise<string | null> {
  const bytes = await readWorkspaceBytes(workspaceDir, relPath, maxBytes);
  return bytes ? bytes.toString('utf8') : null;
}

/** Like readWorkspaceFile, for binary files such as images. */
export async function readWorkspaceBytes(
  workspaceDir: string,
  relPath: string,
  maxBytes = 2_000_000,
): Promise<Buffer | null> {
  if (isAbsolute(relPath) || relPath.split(/[\\/]/).includes('..')) return null;
  const root = await realpath(workspaceDir);
  const full = join(root, relPath);
  let real: string;
  try {
    real = await realpath(full);
  } catch {
    return null;
  }
  const rel = relative(root, real);
  if (rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) return null;
  const st = await lstat(full).catch(() => null);
  if (!st?.isFile()) return null;
  if (st.size > maxBytes) return null;

  const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!handle) return null;
  try {
    const buf = await handle.readFile();
    return buf.subarray(0, maxBytes);
  } finally {
    await handle.close();
  }
}
