import type { AgentRoster } from '../agents/roster.js';
import type { Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';

const KEY = 'usage.limit';
/** If the CLI doesn't say when the window resets, try again after this long. */
export const DEFAULT_LIMIT_BACKOFF_MS = 60 * 60 * 1000;

type LimitState = { resetsAt: string } | null;

/**
 * Global plan usage-limit state (NFR-005, NFR-009). One run hitting the limit means every run
 * would, so the whole office goes on break until the window resets.
 */
export class UsageState {
  private state: LimitState = null;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly roster: AgentRoster,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async load(): Promise<void> {
    this.state = (await this.store.getKv<LimitState>(KEY)) ?? null;
    if (this.state) await this.roster.setBreak(true);
  }

  /** The reset time while the limit is in force, else null. */
  activeLimit(): Date | null {
    if (!this.state) return null;
    const at = new Date(this.state.resetsAt);
    return at.getTime() > this.now().getTime() ? at : null;
  }

  /** Whether a limit was recorded, even if its reset time has passed. */
  get flagged(): boolean {
    return this.state !== null;
  }

  async limitHit(resetsAt: Date | null): Promise<Date> {
    const at = resetsAt ?? new Date(this.now().getTime() + DEFAULT_LIMIT_BACKOFF_MS);
    const current = this.activeLimit();
    if (current && current.getTime() >= at.getTime()) return current;
    this.state = { resetsAt: at.toISOString() };
    await this.store.setKv(KEY, this.state);
    await this.bus.emit('usage.limit_hit', { resetsAt: at.toISOString() });
    await this.roster.setBreak(true);
    return at;
  }

  async resumed(): Promise<void> {
    if (!this.state) return;
    this.state = null;
    await this.store.setKv(KEY, null);
    await this.bus.emit('usage.resumed', {});
    await this.roster.setBreak(false);
  }
}
