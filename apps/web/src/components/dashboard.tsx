'use client';

import type { RunKind } from '@pixel-atelier/events';
import { ExternalLink, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { STAGE_LABEL, formatCost, stageTone, timeAgo } from '@/lib/stages';

import { useFactory } from './factory-context';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Empty,
  ErrorText,
  Input,
  Textarea,
} from './ui';

export function Dashboard() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="space-y-6">
        <NewRunForm />
        <RunList />
      </div>
      <div className="space-y-6">
        <Inbox />
        <Team />
        <Deployments />
      </div>
    </div>
  );
}

function NewRunForm() {
  const router = useRouter();
  const { refresh } = useFactory();
  const [kind, setKind] = useState<RunKind>('greenfield');
  const [title, setTitle] = useState('');
  const [input, setInput] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const run = await api.createRun({
        kind,
        title: title.trim(),
        input: input.trim(),
        ...(kind === 'feature' && repoUrl.trim() && { repoUrl: repoUrl.trim() }),
      });
      await refresh();
      router.push(`/runs/${run.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>New work</CardTitle>
        <div
          className="flex rounded-md border border-line p-0.5 text-xs"
          role="radiogroup"
          aria-label="Kind of work"
        >
          {(['greenfield', 'feature'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => {
                setKind(k);
              }}
              className={cn(
                'rounded px-2.5 py-1',
                kind === k ? 'bg-accent text-accent-fg' : 'hover:bg-muted',
              )}
            >
              {k === 'greenfield' ? 'New app' : 'Change existing repo'}
            </button>
          ))}
        </div>
      </CardHeader>
      <form
        className="space-y-3 p-4"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <Input
          aria-label="Title"
          placeholder={kind === 'greenfield' ? 'Name, e.g. "Recipe box"' : 'Ticket title'}
          value={title}
          maxLength={200}
          required
          onChange={(e) => {
            setTitle(e.target.value);
          }}
        />
        {kind === 'feature' && (
          <Input
            aria-label="Repository"
            placeholder="git@github.com:you/app.git"
            value={repoUrl}
            required
            onChange={(e) => {
              setRepoUrl(e.target.value);
            }}
          />
        )}
        <Textarea
          aria-label={kind === 'greenfield' ? 'Idea' : 'Ticket'}
          placeholder={
            kind === 'greenfield'
              ? 'Describe the app: who it is for, what it should do…'
              : 'Paste the ticket: what should change and why…'
          }
          rows={5}
          value={input}
          required
          onChange={(e) => {
            setInput(e.target.value);
          }}
        />
        <div className="flex items-center justify-between gap-3">
          <ErrorText error={error} />
          <Button
            type="submit"
            disabled={busy || !title.trim() || !input.trim()}
            className="ml-auto"
          >
            <Plus size={16} aria-hidden />
            {busy ? 'Starting…' : 'Start run'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function RunList() {
  const { runs } = useFactory();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Runs</CardTitle>
        <span className="text-xs text-fg-muted">{runs.length}</span>
      </CardHeader>
      {runs.length === 0 ? (
        <Empty>No runs yet. Describe an app above to start one.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {runs.map((r) => (
            <li key={r.id}>
              <Link
                href={`/runs/${r.id}`}
                className="flex items-center gap-3 px-4 py-3 hover:bg-muted/60"
                data-testid="run-row"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{r.title}</div>
                  <div className="truncate text-xs text-fg-muted">
                    {r.kind === 'greenfield' ? 'New app' : 'Change'} · {timeAgo(r.updatedAt)} ·{' '}
                    {formatCost(r.usage.costUsd)}
                    {r.pausedReason && ` · ${r.pausedReason}`}
                  </div>
                </div>
                <Badge tone={stageTone(r.stage)}>{STAGE_LABEL[r.stage]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Inbox() {
  const { notifications, refresh } = useFactory();
  const unread = notifications.filter((n) => !n.read);
  const markAll = async () => {
    await api.markRead('all');
    await refresh();
  };
  return (
    <Card id="inbox">
      <CardHeader>
        <CardTitle>Inbox</CardTitle>
        {unread.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void markAll();
            }}
          >
            Mark all read
          </Button>
        )}
      </CardHeader>
      {notifications.length === 0 ? (
        <Empty>Nothing needs you right now.</Empty>
      ) : (
        <ul className="max-h-80 divide-y divide-line overflow-y-auto">
          {notifications.slice(0, 30).map((n) => (
            <li key={n.id}>
              <Link
                href={n.runId ? `/runs/${n.runId}` : '/'}
                onClick={() => {
                  if (!n.read) void api.markRead([n.id]).then(refresh);
                }}
                className={cn(
                  'block px-4 py-2.5 text-sm hover:bg-muted/60',
                  !n.read && 'font-medium',
                )}
              >
                <span className="flex items-start gap-2">
                  {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" />}
                  <span className="flex-1">{n.title}</span>
                  <span className="shrink-0 text-xs font-normal text-fg-muted">
                    {timeAgo(n.createdAt)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const ROLE_LABEL = {
  pm: 'PM',
  architect: 'Architect',
  engineer: 'Engineer',
  qa: 'QA',
  reviewer: 'Reviewer',
  devops: 'DevOps',
} as const;

const STATUS_TONE = {
  working: 'active',
  thinking: 'active',
  waiting: 'gate',
  stuck: 'bad',
  idle: 'neutral',
  on_break: 'warn',
} as const;

function Team() {
  const { agents } = useFactory();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team</CardTitle>
        <Link href="/office" className="text-xs text-accent hover:underline">
          Open office
        </Link>
      </CardHeader>
      <ul className="divide-y divide-line">
        {agents.map((a) => (
          <li key={a.id} className="flex items-center gap-3 px-4 py-2 text-sm">
            <span className="w-24 shrink-0 font-medium">
              {ROLE_LABEL[a.role]}
              {a.temp && <span className="ml-1 text-xs font-normal text-fg-muted">(temp)</span>}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{a.task ?? ''}</span>
            <Badge tone={STATUS_TONE[a.status]}>{a.status.replace('_', ' ')}</Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Deployments() {
  const { deployments } = useFactory();
  const live = deployments.filter((d) => d.status === 'running');
  return (
    <Card>
      <CardHeader>
        <CardTitle>Deployed apps</CardTitle>
      </CardHeader>
      {live.length === 0 ? (
        <Empty>Nothing deployed yet.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {live.map((d) => (
            <li key={d.id} className="flex items-center gap-2 px-4 py-2 text-sm">
              <a
                href={d.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                {d.url}
                <ExternalLink size={12} aria-hidden />
              </a>
              <Link
                href={`/runs/${d.runId}`}
                className="ml-auto text-xs text-fg-muted hover:underline"
              >
                run
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
