import type { AppManifest } from '@pixel-atelier/roles';

/** Read-only git and the usual npm steps, which every agent may need to check its work. */
const COMMON = [
  'git status',
  'git status *',
  'git diff',
  'git diff *',
  'git log',
  'git log *',
  'git show *',
  'npm ci',
  'npm install',
  'npm install *',
  'npm test',
  'npm test *',
  'npm run *',
  'node --test',
  'node --test *',
];

/** A manifest command is allowed as written only if it is one plain command. */
const PLAIN = /^[\w@./:=+, -]+$/;

/**
 * The shell commands an agent may run without asking (ADR-0008). They are the commands the
 * factory itself runs on the agent's code (install, test, build), read-only git and, for QA,
 * plain requests to the app under test at its own address.
 */
export function agentCommands(o: {
  manifest?: AppManifest | null;
  appUrl?: string | undefined;
}): string[] {
  const out = [...COMMON];
  const m = o.manifest;
  for (const cmd of m ? [m.install, m.test, m.build] : []) {
    const c = cmd?.trim();
    if (c && PLAIN.test(c) && !out.includes(c)) out.push(c, `${c} *`);
  }
  if (o.appUrl) {
    const origin = new URL(o.appUrl).origin;
    for (const flags of ['', '-s ', '-i ', '-si ', '-sS ']) {
      out.push(`curl ${flags}${origin}`, `curl ${flags}${origin}/*`);
    }
  }
  return out;
}
