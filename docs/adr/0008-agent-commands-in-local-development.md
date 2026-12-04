# 0008. Shell commands agents may run in local development

- Status: Proposed
- Date: 2026-12-05

## Context

Inside a runner container agents run Claude Code with `--permission-mode bypassPermissions`
(ADR-0004): the container is the sandbox. In local development (`SANDBOX=local`) they run on the
owner's machine with `acceptEdits`, which lets them edit files in the workspace but asks before
any shell command. A headless run (`claude -p`) can't answer, so every command failed with "This
command requires approval".

In the run "change the weather location to tokyo" (2026-12-04) no agent could run `npm ci`,
`npm test`, `npm run build`, `node --test` or `curl`. The Engineer could not see its own tests
fail, the Reviewer could not run the tests, and QA could not look at the preview before writing
its plan (S4-Q64).

## Options considered

1. **`bypassPermissions` locally too.** Agents could run anything on the owner's machine,
   outside the workspace. Rejected.
2. **Ask the owner for each command.** A headless run has no one to ask, and the factory is
   meant to run unattended.
3. **Allow a short list of commands with `--allowedTools`.** Agents can run the checks the
   factory already runs on their code, and nothing else.

## Decision

Option 3. `agentCommands()` (`apps/orchestrator/src/stages/agent-commands.ts`) gives every
agent, as Claude Code Bash rules:

- read-only git: `git status`, `git diff`, `git log`, `git show`;
- the usual npm steps: `npm ci`, `npm install`, `npm test`, `npm run …`, `node --test`;
- the app manifest's own `install`, `test` and `build` commands, when each is one plain command
  (no `&&`, `;`, pipes or substitutions);
- for QA only, `curl` to the preview's exact origin (for example
  `curl -s http://127.0.0.1:41196/*`), not to any other host.

The CLI runtime adds `--allowedTools` only in `acceptEdits` mode; in a container nothing asks.

This adds no new power. The factory already runs the agents' install, test and build on this
machine, from the `package.json` the agents wrote, so an agent that runs `npm test` runs the same
code the factory runs next. Arbitrary commands (`node -e`, `curl` to other sites, `rm` outside
the workspace) still need approval, so they still fail.

Checked with the real CLI (2.1.335, Haiku): the allowed commands ran, while `node -e` and
`curl http://example.com/` were refused. A rule ending in `:*` is read as the old prefix syntax,
so the curl rules end in `/*` or with the bare origin.

## Consequences

- Agents in local development can check their own work, so fewer runs fail at the factory's
  checks and the Reviewer's verdict rests on a test run it saw.
- An agent that picks a command outside the list still can't run it. Its report says so, and the
  factory's own checks still decide.
- New stacks with other commands need their manifest commands to be plain, or an entry here.
