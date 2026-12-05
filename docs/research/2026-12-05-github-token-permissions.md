# GitHub token permissions for the factory (research for S4-Q65)

- Date: 2026-12-05
- Asked by: the owner, "update the README for the required permission for the github token" (discovery log Session 4, row 65)
- Used by: `deploy/README.md` (GitHub token), [ADR-0009](../adr/0009-agents-on-the-factory-vm.md), NFR-014

## What the factory calls

From `packages/git/src/github.ts` (Octokit):

| Call                                                   | REST endpoint                                  |
| ------------------------------------------------------ | ---------------------------------------------- |
| `repos.createForAuthenticatedUser` / `repos.createInOrg` | `POST /user/repos`, `POST /orgs/{org}/repos` |
| `pulls.list`, `pulls.get`                              | `GET /repos/{o}/{r}/pulls[/{n}]`               |
| `pulls.create`, `pulls.update`                         | `POST /repos/{o}/{r}/pulls`, `PATCH …/pulls/{n}` |
| `pulls.merge` (squash)                                 | `PUT /repos/{o}/{r}/pulls/{n}/merge`           |

Pushes and clones go over SSH with the separate SSH key (NFR-013), so the token isn't used for them by the orchestrator. Agents on the factory VM (ADR-0009) get the token as `GH_TOKEN` for `gh`, which pushes over HTTPS.

## Findings

| Need                       | Fine-grained permission         | How sure                                                                                             |
| -------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Create a repository in an org | Administration: write        | Stated on the org-create endpoint's docs [2]                                                         |
| Create a repository for a user | Administration: write       | The permissions page [1] lists it, but that section was not read in full; same as the org endpoint |
| List, read, open, update PRs | Pull requests: read / write   | Permissions page [1], read only in summary                                                           |
| Merge a PR                 | Contents: write                 | Permissions page [1], read only in summary                                                           |
| Push over HTTPS (`gh`, `git`) | Contents: write              | The token page's "push access" example uses `contents:write` [3]                                     |
| Every token                | Metadata: read                  | Added by GitHub automatically [3]                                                                    |

Other facts from the sources:

- Fine-grained tokens can't act on repositories where the user is only an outside or repository collaborator [3].
- `gh auth login --with-token` is documented for classic tokens; for fine-grained tokens gh's manual says to favour the `GH_TOKEN` variable [4]. The factory's start script sets `GH_TOKEN` from the token file.
- A refused call returns an `X-Accepted-GitHub-Permissions` header naming the permission it wanted [1], which is the quickest check if a permission turns out to be missing.

## Not settled

- Whether a token with **Only select repositories** can create new repositories. No page read says so. The README asks for **All repositories** and suggests a factory-only organization so that "all" stays small.
- The pull-request and merge rows were not read verbatim (the permissions page was cut off). The first real run on the VM will confirm them; the header above names anything missing.

## Sources

1. GitHub Docs, "Permissions required for fine-grained personal access tokens": https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens
2. GitHub Docs, "REST API endpoints for repositories", Create an organization repository: https://docs.github.com/en/rest/repos/repos#create-an-organization-repository
3. GitHub Docs, "Managing your personal access tokens": https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
4. GitHub CLI manual, `gh auth login`: https://cli.github.com/manual/gh_auth_login
