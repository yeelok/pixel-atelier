import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import { InvalidTransitionError, NotFoundError } from '../pipeline/engine.js';
import type { ContainerManager } from '../sandbox/containers.js';
import type { GitService } from '../workspace/git.js';
import { appName } from './deploy.js';
import { previewName } from './preview.js';

/**
 * Deletes a project from the factory: its runs, history, documents, previews and running app,
 * and its local copy of the code. A repository on GitHub is left alone.
 */
export class ProjectService {
  constructor(
    private readonly deps: {
      store: Store;
      bus: EventBus;
      git: Pick<GitService, 'mirrorPath'>;
      containers: ContainerManager;
      workspacesDir: string;
      appsDir: string;
      evidenceDir: string;
      /** The PM's pictures for its questions (FR-033). */
      questionsDir?: string;
    },
  ) {}

  async delete(id: string): Promise<void> {
    const { store, bus, git, containers } = this.deps;
    const project = await store.getProject(id);
    if (!project) throw new NotFoundError('project not found');
    const active = (await store.listRuns({ activeOnly: true })).filter((r) => r.projectId === id);
    if (active.length > 0) {
      throw new InvalidTransitionError(
        `Stop its ${active.length === 1 ? 'run' : 'runs'} first: ${active.map((r) => r.title).join(', ')}`,
      );
    }
    // With its data: a compose app's volumes go too (ADR-0010).
    await containers.remove(appName(project.slug));
    const runIds = await store.deleteProject(id);
    for (const runId of runIds) {
      await containers.remove(previewName(runId));
      await rm(join(this.deps.workspacesDir, runId), { recursive: true, force: true });
      await rm(join(this.deps.evidenceDir, runId), { recursive: true, force: true });
      if (this.deps.questionsDir) {
        await rm(join(this.deps.questionsDir, runId), { recursive: true, force: true });
      }
    }
    await rm(join(this.deps.appsDir, project.slug), { recursive: true, force: true });
    await rm(git.mirrorPath(id), { recursive: true, force: true });
    await bus.emit('project.deleted', { name: project.name }, { projectId: id });
  }
}
