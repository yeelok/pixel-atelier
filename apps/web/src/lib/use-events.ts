'use client';

import { FactoryEvent } from '@pixel-atelier/events';
import { useEffect, useRef, useState } from 'react';

export type StreamState = 'connecting' | 'open' | 'error';

/** Every event type, for registering named SSE listeners. */
const EVENT_TYPES = FactoryEvent.options.map((o) => o.shape.type.value);

/**
 * Subscribe to the orchestrator's event stream (FR-022). The browser's EventSource reconnects
 * by itself and sends Last-Event-ID, so the server replays what was missed.
 */
export function useEventStream(
  onEvent: (e: FactoryEvent) => void,
  opts: { runId?: string } = {},
): StreamState {
  const handler = useRef(onEvent);
  const [state, setState] = useState<StreamState>('connecting');

  useEffect(() => {
    handler.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    const qs = opts.runId ? `?runId=${encodeURIComponent(opts.runId)}` : '';
    const source = new EventSource(`/api/events${qs}`);
    const onMessage = (msg: MessageEvent<string>) => {
      let raw: unknown;
      try {
        raw = JSON.parse(msg.data);
      } catch {
        return;
      }
      const parsed = FactoryEvent.safeParse(raw);
      if (parsed.success) handler.current(parsed.data);
    };
    source.onopen = () => {
      setState('open');
    };
    source.onerror = () => {
      setState('error');
    };
    for (const type of EVENT_TYPES) source.addEventListener(type, onMessage);
    return () => {
      source.close();
    };
  }, [opts.runId]);

  return state;
}
