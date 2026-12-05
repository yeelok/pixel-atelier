# 0010. Apps made of several containers run from their compose.yaml

- Status: Accepted
- Date: 2026-12-05

## Context

ADR-0009 builds each preview and deployed app from the `Dockerfile` at the app's root and runs
it as one container. An app that needs a database or a cache next to it can't run that way.
The owner said apps needing `compose.yaml` "will be used soon" (S4-Q65, discovery log row 66).

The factory has to know three things about such an app: which container serves it (that one
gets `PORT`, the settings and the published port), how to keep a preview and the live app of
the same project from clashing, and what happens to the app's data.

## Options considered

How the factory finds the service that serves the app:

1. **By convention only:** the service named `app`. Nothing to configure, but an app whose
   service must have another name can't run.
2. **The manifest names it:** a required `service` in `pixel-atelier.json` for compose apps.
   Explicit, but one more thing an agent can get wrong, and the manifest gains a field that
   only means something when another file exists.
3. **A label in `compose.yaml`** (e.g. `pixel-atelier.serve: "true"`). Keeps it in one file,
   but agents know compose labels less well than service names, and two labelled services
   would need a rule.
4. **The only service with a `build:`** or **the only one with `ports:`**. Guesswork that
   breaks as soon as a second service is built or publishes a port.

How the factory changes the app's compose file:

1. **Rewrite it:** read the app's file (`docker compose config`), change it, write a new one.
   The resolved file holds interpolated values, so settings would land on disk.
2. **An override file layered with a second `--file`.** Compose merges it; `!override` and
   `!reset` replace or drop lists and values. Only setting names go in it.

## Decision

- An app with `compose.yaml` at its root (or another name `docker compose` looks for:
  `compose.yml`, `docker-compose.yaml`, `docker-compose.yml`) runs as a compose project named
  after the container name (`pa-preview-<run>` or `pa-app-<project>`). Without one, the app
  runs from its `Dockerfile` as before.
- **The service named `app` serves the app, unless the manifest names another as `service`**
  (option 1, with option 2 as an escape hatch). The factory reads the service names with
  `docker compose config --services` and fails the start with a clear message if that service is missing;
  a failed preview goes back to the Engineer like a Dockerfile that doesn't build.
- The factory writes an override to a temporary folder for each start:
  - The app's service gets `container_name` set to the container name, its ports replaced
    with the allocated host port (`!override`), and `PORT` and the settings by name only
    (compose takes their values from its environment). It carries the factory's labels.
  - Every other service loses its host ports and any fixed `container_name` (`!reset`), so a
    preview and the live app of one project run at the same time.
  - Every service gets `restart: no` for a preview and `unless-stopped` for a deployed app.
- The settings and `PORT` are in the compose CLI's environment, so `compose.yaml` can use them
  as `${NAME}`, e.g. to give a database its password.
- Start: `config`, then `build` (the running app is left alone if this fails), then the old
  container of that name goes, then `up --detach --remove-orphans`. Images the build replaced
  are pruned.
- Remove: `docker compose --project-name <name> down --remove-orphans --rmi local`, with
  `--volumes` for a preview and without it for a deployed app (also when its project is
  deleted). It runs from a neutral folder by project name alone, so a compose file in the
  orchestrator's folder is never picked up.
- Because the serving container has the container name, `isRunning`, `probe` and `list` work
  unchanged. `logs` sees the compose project label on that container and returns every
  service's logs, so a database that fails shows too.
- The Architect and Engineer are told when to add `compose.yaml`, that the service is `app`,
  not to publish ports or set `container_name`, about `${NAME}` and named volumes, and the
  Engineer how to check a compose app and clean it up.

## Consequences

- Apps can bring a database or cache. The preview and the live app each get their own copy of
  every service, network and volume.
- Deleting a project stops its app but keeps its data volumes (`pa-app-<project>_<volume>`),
  as the dashboard only promises the app stops. They have to be removed by hand
  (`docker volume rm`), and a new project with the same slug would find them.
- A service that depends on host networking or a fixed container name won't behave as written.
- Needs Compose 2.24.4 or newer for `!override` and `!reset`; checked with Compose 5.1 on Docker
  29.4. `SANDBOX=docker` (ADR-0005) and local processes still run only the manifest's start
  command.
