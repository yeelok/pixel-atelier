'use client';

import type { AppStatusDto } from '@pixel-atelier/events';
import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';

import { Button, ErrorText } from './ui';

const POLL_MS = 2000;

/**
 * Whether a deployed app answers right now, with a button to start it again when it does not
 * (after a crash, a reboot, or a restart of a factory that runs apps as local processes).
 */
export function AppStatus({ projectId, name }: { projectId: string; name: string }) {
  const [status, setStatus] = useState<AppStatusDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await api.appStatus(projectId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const relaunching = status?.relaunching ?? false;
  useEffect(() => {
    if (!relaunching) return;
    const t = setInterval(() => {
      void load();
    }, POLL_MS);
    return () => {
      clearInterval(t);
    };
  }, [relaunching, load]);

  const relaunch = async () => {
    setError(null);
    try {
      setStatus(await api.relaunchApp(projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const state = !status ? 'checking' : relaunching ? 'relaunching' : status.up ? 'up' : 'down';
  const label = {
    checking: 'Checking…',
    relaunching: 'Relaunching…',
    up: 'Running',
    down: 'Not responding',
  }[state];

  return (
    <div className="w-full space-y-1">
      <div className="flex items-center gap-2">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 text-xs',
            state === 'up' && 'text-good',
            state === 'down' && 'text-bad',
            (state === 'checking' || state === 'relaunching') && 'text-fg-muted',
          )}
          role="status"
          aria-label={`${name}: ${label}`}
        >
          <span
            className={cn(
              'size-2 rounded-full bg-current',
              state === 'relaunching' && 'animate-pulse',
            )}
            aria-hidden
          />
          {label}
        </span>
        {status && !status.up && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="ml-auto h-7 gap-1 px-2 text-xs"
            disabled={relaunching}
            aria-label={`Relaunch ${name}`}
            onClick={() => {
              void relaunch();
            }}
          >
            <RotateCw size={12} aria-hidden className={cn(relaunching && 'animate-spin')} />
            Relaunch
          </Button>
        )}
      </div>
      <ErrorText error={error} />
      {status?.error && !relaunching && !status.up && (
        <details className="text-xs">
          <summary className="cursor-pointer text-bad">Why the last relaunch failed</summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 font-mono whitespace-pre-wrap">
            {status.error}
          </pre>
        </details>
      )}
    </div>
  );
}
