import type { AgentDto, AgentRole, AgentStatus } from '@pixel-atelier/events';
import { ROLE_ORDER } from '@pixel-atelier/roles';

import type { EventBus } from '../events/bus.js';

type Agent = AgentDto;

/**
 * The office staff (FR-021): six core agents always seated, plus temp hires when more than one
 * agent of a role is needed at once (concurrency > 1). Emits status events for the office view.
 */
export class AgentRoster {
  private agents = new Map<string, Agent>();
  private tempCounter = 0;

  constructor(private readonly bus: EventBus) {
    for (const role of ROLE_ORDER) {
      this.agents.set(role, {
        id: role,
        role,
        status: 'idle',
        runId: null,
        task: null,
        temp: false,
      });
    }
  }

  list(): AgentDto[] {
    return [...this.agents.values()].map((a) => ({ ...a }));
  }

  /** Give a role's agent a job. Hires a temp if the core agent is busy. */
  async assign(role: AgentRole, runId: string, task: string): Promise<string> {
    const core = this.agents.get(role);
    let agent: Agent;
    if (core && core.runId === null) {
      agent = core;
    } else {
      this.tempCounter++;
      const id = `temp-${role}-${String(this.tempCounter)}`;
      agent = { id, role, status: 'idle', runId: null, task: null, temp: true };
      this.agents.set(id, agent);
      await this.bus.emit('agent.hired', { role }, { agentId: id, runId });
    }
    agent.runId = runId;
    await this.setStatus(agent.id, 'working', { task });
    return agent.id;
  }

  async setStatus(
    agentId: string,
    status: AgentStatus,
    opts: { task?: string | null; reason?: string } = {},
  ): Promise<void> {
    const agent = this.agents.get(agentId);
    if (!agent) return;
    if (opts.task !== undefined) agent.task = opts.task;
    if (agent.status === status && opts.task === undefined && opts.reason === undefined) return;
    agent.status = status;
    await this.bus.emit(
      'agent.status_changed',
      {
        status,
        ...(opts.reason !== undefined && { reason: opts.reason }),
        ...(agent.task !== null && { task: agent.task }),
      },
      { agentId, ...(agent.runId !== null && { runId: agent.runId }) },
    );
  }

  /** The agent finished its job: core agents go idle, temps leave the office. */
  async release(agentId: string): Promise<void> {
    const agent = this.agents.get(agentId);
    if (!agent) return;
    const runId = agent.runId;
    agent.runId = null;
    agent.task = null;
    if (agent.temp) {
      this.agents.delete(agentId);
      await this.bus.emit(
        'agent.released',
        { role: agent.role },
        {
          agentId,
          ...(runId !== null && { runId }),
        },
      );
    } else {
      await this.setStatus(agentId, 'idle', { task: null });
    }
  }

  /** Usage limit hit or lifted: everyone to (or back from) the break room. */
  async setBreak(onBreak: boolean): Promise<void> {
    for (const agent of this.agents.values()) {
      if (onBreak && agent.status !== 'on_break') {
        await this.setStatus(agent.id, 'on_break', { reason: 'usage limit' });
      } else if (!onBreak && agent.status === 'on_break') {
        await this.setStatus(agent.id, agent.runId ? 'waiting' : 'idle');
      }
    }
  }
}
