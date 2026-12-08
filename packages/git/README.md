# packages/git

The `GitProvider` interface for the hosted git service (NFR-003, NFR-014): create a repository, open, check and merge pull requests.

- `provider.ts`: the interface, `parseRepoUrl` and `MergeConflictError`.
- `github.ts`: `GitHubProvider`, the only adapter so far (Octokit with the owner's GitHub token). Bitbucket and others would implement the same interface.

Git transport itself (clone, fetch, push over SSH) is not here: the orchestrator's trusted mirror does it (`apps/orchestrator/src/workspace/git.ts`, ADR-0005).

```bash
pnpm --filter @pixel-atelier/git test
```
