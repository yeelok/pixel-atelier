import type { AgentRole } from '@pixel-atelier/events';
import { getRole } from '@pixel-atelier/roles';
import type { AgentActivity, AgentResult, ModelRuntime } from '@pixel-atelier/runtime';

import type { AgentRoster } from '../agents/roster.js';
import type { RunRow, Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import type { Watchdog } from '../watchdog/watchdog.js';

const FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const OUTPUT_FLUSH_MS = 1000;
const OUTPUT_MAX = 2000;
const PROGRESS_THROTTLE_MS = 60_000;

export type InvokeOptions = {
  run: RunRow;
  role: AgentRole;
  /** Shown on the agent's desk, e.g. "Writing the spec". */
  task: string;
  prompt: string;
  workspaceDir: string;
  signal: AbortSignal;
  env?: Record<string, string>;
  network?: 'agent' | 'apps';
  timeoutMs?: number;
  model?: string;
  allowedCommands?: string[];
};

/**
 * Runs one agent and turns its activity into office events: status lights, speech bubbles
 * (`agent.tool_used`), desk monitors (`agent.output`), usage totals, watchdog progress.
 */
export class AgentInvoker {
  constructor(
    private readonly deps: {
      runtime: ModelRuntime;
      roster: AgentRoster;
      bus: EventBus;
      store: Store;
      watchdog: Watchdog;
      defaultTimeoutMs: number;
    },
  ) {}

  async invoke(o: InvokeOptions): Promise<AgentResult> {
    const { runtime, roster, bus, store, watchdog } = this.deps;
    const role = getRole(o.role);
    const agentId = await roster.assign(o.role, o.run.id, o.task);
    const ctx = { runId: o.run.id, projectId: o.run.projectId, agentId };

    let pending: Promise<unknown> = Promise.resolve();
    const queue = (fn: () => Promise<unknown>) => {
      pending = pending.then(fn).catch(() => undefined);
    };
    let output = '';
    let lastProgress = 0;
    let thinking = false;
    const flush = () => {
      if (!output) return;
      const chunk = output.slice(-OUTPUT_MAX);
      output = '';
      queue(() => bus.emit('agent.output', { chunk }, ctx));
    };
    const timer = setInterval(flush, OUTPUT_FLUSH_MS);

    const onActivity = (a: AgentActivity) => {
      switch (a.type) {
        case 'thinking':
          if (!thinking) {
            thinking = true;
            queue(() => roster.setStatus(agentId, 'thinking'));
          }
          break;
        case 'tool_use':
          if (thinking) {
            thinking = false;
            queue(() => roster.setStatus(agentId, 'working'));
          }
          queue(() => bus.emit('agent.tool_used', { tool: a.tool, summary: a.summary }, ctx));
          output += `› ${a.summary}\n`;
          if (FILE_TOOLS.has(a.tool) && Date.now() - lastProgress > PROGRESS_THROTTLE_MS) {
            lastProgress = Date.now();
            queue(() => watchdog.progress(o.run.id));
          }
          break;
        case 'text':
          output += `${a.text}\n`;
          break;
        default:
          break;
      }
    };

    try {
      const result = await runtime.run(
        {
          runId: o.run.id,
          agentId,
          role: o.role,
          workspaceDir: o.workspaceDir,
          prompt: o.prompt,
          systemPrompt: role.systemPrompt,
          maxTurns: role.maxTurns,
          timeoutMs: o.timeoutMs ?? this.deps.defaultTimeoutMs,
          signal: o.signal,
          ...(o.env && { env: o.env }),
          ...(o.network && { network: o.network }),
          ...(o.model && { model: o.model }),
          ...(o.allowedCommands?.length && { allowedCommands: o.allowedCommands }),
        },
        onActivity,
      );
      clearInterval(timer);
      flush();
      await pending;
      const totals = await store.addRunUsage(o.run.id, result.usage);
      await bus.emit(
        'run.usage_updated',
        {
          costUsd: totals.costUsd,
          durationMs: totals.durationMs,
          turns: totals.turns,
          inputTokens: totals.inputTokens,
          outputTokens: totals.outputTokens,
        },
        { runId: o.run.id, projectId: o.run.projectId },
      );
      if (!result.ok && result.error && result.error.kind !== 'aborted') {
        await roster.setStatus(agentId, 'stuck', { reason: result.error.message.slice(0, 200) });
      }
      return result;
    } finally {
      clearInterval(timer);
      await pending;
      await roster.release(agentId);
    }
  }
}
