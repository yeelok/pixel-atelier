import { monotonicFactory } from 'ulid';

import { FactoryEvent, type EventData, type EventOf, type EventType } from './events.js';

/** Monotonic: ids from the same millisecond still sort in creation order (SSE catch-up relies on it). */
const ulid = monotonicFactory();

export type EventContext = {
  runId?: string;
  projectId?: string;
  agentId?: string;
};

/**
 * Build a validated event with a fresh ULID and timestamp.
 * Throws a ZodError if the data doesn't match the schema for `type`.
 */
export function createEvent<T extends EventType>(
  type: T,
  data: EventData<T>,
  context: EventContext = {},
  now: Date = new Date(),
): EventOf<T> {
  return FactoryEvent.parse({
    id: ulid(now.getTime()),
    ts: now.toISOString(),
    ...context,
    type,
    data,
  }) as EventOf<T>;
}

/** Validate an unknown value (e.g. from SSE or the DB) as a FactoryEvent. */
export function parseEvent(input: unknown): FactoryEvent {
  return FactoryEvent.parse(input);
}

/** Like parseEvent, but returns a result object instead of throwing. */
export function safeParseEvent(input: unknown) {
  return FactoryEvent.safeParse(input);
}
