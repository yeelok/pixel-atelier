import {
  createEvent,
  type EventContext,
  type EventData,
  type EventOf,
  type EventType,
  type FactoryEvent,
} from '@pixel-atelier/events';

import type { Store } from '../db/store.js';

export type Listener = (e: FactoryEvent) => void;

/**
 * Persist-then-fan-out event bus (FR-022). Every event is appended to the `events` table before
 * listeners see it, so SSE clients can always catch up from the log.
 */
export class EventBus {
  private listeners = new Set<Listener>();
  /** Serializes writes so event ids stay in append order. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly onError: (err: unknown) => void = () => undefined,
  ) {}

  emit<T extends EventType>(
    type: T,
    data: EventData<T>,
    context: EventContext = {},
  ): Promise<EventOf<T>> {
    const next = this.chain.then(async () => {
      const event = createEvent(type, data, context);
      await this.store.appendEvent(event);
      for (const l of this.listeners) {
        try {
          l(event);
        } catch (err) {
          this.onError(err);
        }
      }
      return event;
    });
    this.chain = next.catch((err: unknown) => {
      this.onError(err);
    });
    return next;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Resolves when every emit so far has been persisted. */
  async flush(): Promise<void> {
    await this.chain;
  }
}
