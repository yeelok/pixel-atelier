'use client';

import { FactoryEvent } from '@pixel-atelier/events';
import { useEffect, useRef, useState } from 'react';

export type StreamState = 'connecting' | 'open' | 'error';

/** Every event type, for registering named SSE listeners. */
const EVENT_TYPES = FactoryEvent.options.map((o) => o.shape.type.value);

/** Wait before opening a new stream once the browser has given up on one. */
const REOPEN_MS = 5000;

/**
 * Subscribe to the orchestrator's event stream (FR-022). The browser's EventSource reconnects
 * by itself after a dropped connection and sends Last-Event-ID, so the server replays what was
 * missed. If the orchestrator is down, though, the web proxy answers with an error and the
 * browser closes the stream for good: then this opens a new one every few seconds, and the
 * caller reloads its snapshot when the state goes back to 'open'.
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
    let source: EventSource | null = null;
    let reopen: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      reopen = null;
      const s = new EventSource(`/api/events${qs}`);
      source = s;
      s.onopen = () => {
        setState('open');
      };
      s.onerror = () => {
        setState('error');
        if (s.readyState === EventSource.CLOSED && reopen === null) {
          reopen = setTimeout(open, REOPEN_MS);
        }
      };
      for (const type of EVENT_TYPES) s.addEventListener(type, onMessage);
    };
    open();
    return () => {
      if (reopen !== null) clearTimeout(reopen);
      source?.close();
    };
  }, [opts.runId]);

  return state;
}
