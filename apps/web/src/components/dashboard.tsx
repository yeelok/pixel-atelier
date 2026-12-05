'use client';

import type { ProjectDto, RunDto, RunKind } from '@pixel-atelier/events';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { PIPELINE, STAGE_LABEL, formatCost, isGate, stageTone, timeAgo } from '@/lib/stages';

import { AppStatus } from './app-status';
import { useFactory } from './factory-context';
import { RunLink, useOpenRun } from './run-link';
import { Settings } from './settings';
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

/** The classic list dashboard (`/dashboard`): every factory feature as plain cards. */
export function Dashboard() {
  const { runs } = useFactory();
  // "New run" on a project fills the form with it.
  const [projectId, setProjectId] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      <PipelineBoard runs={runs} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <div id="new-run">
            <NewRunForm key={projectId ?? ''} projectId={projectId} />
          </div>
          <RunList />
        </div>
        <div className="space-y-6">
          <Projects
            onNewRun={(id) => {
              setProjectId(id);
              document.getElementById('new-run')?.scrollIntoView({ behavior: 'smooth' });
            }}
          />
          <Inbox />
          <Team />
          <Settings />
        </div>
      </div>
    </div>
  );
}

/** A kanban of active runs by stage: the plain 2D view of the office floor. */
export function PipelineBoard({ runs }: { runs: RunDto[] }) {
  const columns = PIPELINE.filter((s) => s !== 'done');
  const active = runs.filter((r) => r.stage !== 'done' && r.stage !== 'failed');
  const where = (r: RunDto) => (r.stage === 'paused' ? (r.resumeStage ?? 'queued') : r.stage);
  return (
    <section aria-label="Pipeline" data-testid="pipeline-board">
      <div className="grid gap-2 overflow-x-auto pb-2 [grid-template-columns:repeat(9,minmax(130px,1fr))]">
        {columns.map((s) => (
          <div
            key={s}
            className={cn('rounded-lg border border-line bg-panel', isGate(s) && 'border-gate/50')}
          >
            <div className="border-b border-line px-2 py-1.5 text-xs font-semibold">
              {STAGE_LABEL[s]}
            </div>
            <ul className="space-y-1 p-2">
              {active
                .filter((r) => where(r) === s)
                .map((r) => (
                  <li key={r.id}>
                    <RunLink
                      id={r.id}
                      className="block w-full rounded-md border border-line px-2 py-1 text-xs hover:bg-muted"
                    >
                      {r.title}
                      {r.stage === 'paused' && <span className="ml-1 text-warn">(paused)</span>}
                    </RunLink>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/** "Another repository": a feature run on a repo the factory hasn't seen yet. */
const OTHER_REPO = 'other';

/** A short label for where a project's code lives. */
export function codeHome(p: ProjectDto): string {
  if (p.repoUrl)
    return p.repoUrl.replace(/^git@[^:]+:|^https:\/\/[^/]+\//, '').replace(/\.git$/, '');
  return p.hasCode ? 'Kept in the factory' : 'No code yet';
}

export function NewRunForm({
  onCreated,
  projectId,
}: { onCreated?: (id: string) => void; projectId?: string | null } = {}) {
  const router = useRouter();
  const openRun = useOpenRun();
  const { projects, refresh } = useFactory();
  const [kind, setKind] = useState<RunKind>(projectId ? 'feature' : 'greenfield');
  const [title, setTitle] = useState('');
  const [input, setInput] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  // The app to change: a project id, or OTHER_REPO. Empty until projects load.
  const [target, setTarget] = useState(projectId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name));
  const chosen = target || (sorted[0]?.id ?? OTHER_REPO);
  const project = projects.find((p) => p.id === chosen);
  const change = kind === 'feature';
  // A project with no code yet is built from scratch, as a new app in that project.
  const fresh = change && project !== undefined && !project.hasCode;

  const submit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const run = await api.createRun({
        kind: fresh ? 'greenfield' : kind,
        title: title.trim(),
        input: input.trim(),
        ...(change && project && { projectId: project.id }),
        ...(change && !project && repoUrl.trim() && { repoUrl: repoUrl.trim() }),
      });
      await refresh();
      setBusy(false);
      setTitle('');
      setInput('');
      onCreated?.(run.id);
      if (openRun) openRun(run.id);
      else router.push(`/runs/${run.id}`);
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
              {k === 'greenfield' ? 'New app' : 'Change an app'}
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
        {change && (
          <div className="space-y-1.5">
            <select
              aria-label="App"
              value={chosen}
              onChange={(e) => {
                setTarget(e.target.value);
              }}
              className="h-10 w-full rounded-md border border-line bg-bg px-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
            >
              {sorted.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {codeHome(p)}
                </option>
              ))}
              <option value={OTHER_REPO}>Another repository…</option>
            </select>
            {fresh && (
              <p className="text-xs text-fg-muted">
                This project has no code yet, so the team builds it from scratch.
              </p>
            )}
          </div>
        )}
        <Input
          aria-label="Title"
          placeholder={change ? 'Ticket title' : 'Name, e.g. "Recipe box"'}
          value={title}
          maxLength={200}
          required
          onChange={(e) => {
            setTitle(e.target.value);
          }}
        />
        {change && !project && (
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
          aria-label={change ? 'Ticket' : 'Idea'}
          placeholder={
            change
              ? 'Paste the ticket: what should change and why…'
              : 'Describe the app: who it is for, what it should do…'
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

/**
 * Your projects, and a form to add one by name, with an existing repository or none (the
 * factory makes one on GitHub on its first run, when GitHub is set up).
 */
export function Projects({ onNewRun }: { onNewRun?: (projectId: string) => void }) {
  const { projects, runs, deployments, refresh } = useFactory();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const add = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createProject({
        name: name.trim(),
        ...(repoUrl.trim() && { repoUrl: repoUrl.trim() }),
      });
      await refresh();
      setName('');
      setRepoUrl('');
      setAdding(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Projects</CardTitle>
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={adding}
          onClick={() => {
            setAdding((v) => !v);
          }}
        >
          <Plus size={14} aria-hidden />
          Add project
        </Button>
      </CardHeader>
      {adding && (
        <form
          className="space-y-2 border-b border-line p-4"
          onSubmit={(e) => {
            void add(e);
          }}
        >
          <Input
            aria-label="Project name"
            placeholder='Name, e.g. "Recipe box"'
            value={name}
            maxLength={100}
            required
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <Input
            aria-label="Repository (optional)"
            placeholder="Existing repo (optional): git@github.com:you/app.git"
            value={repoUrl}
            onChange={(e) => {
              setRepoUrl(e.target.value);
            }}
          />
          <p className="text-xs text-fg-muted">
            Leave the repository empty for a new app: the factory creates one on its first run.
          </p>
          <div className="flex items-center justify-between gap-3">
            <ErrorText error={error} />
            <Button type="submit" size="sm" disabled={busy || !name.trim()} className="ml-auto">
              {busy ? 'Adding…' : 'Add'}
            </Button>
          </div>
        </form>
      )}
      {sorted.length === 0 ? (
        <Empty>No projects yet. Add one, or start a new app.</Empty>
      ) : (
        <ul className="divide-y divide-line" aria-label="Projects">
          {sorted.map((p) => {
            const own = runs.filter((r) => r.projectId === p.id);
            const live = deployments.find((d) => d.projectId === p.id && d.status === 'running');
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span
                  className="size-2.5 shrink-0 rounded-sm"
                  style={{ background: p.color }}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{p.name}</p>
                  <p className="truncate text-xs text-fg-muted">
                    {codeHome(p)} · {own.length} {own.length === 1 ? 'run' : 'runs'}
                  </p>
                </div>
                {onNewRun && (
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`New run on ${p.name}`}
                    onClick={() => {
                      onNewRun(p.id);
                    }}
                  >
                    New run
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${p.name}`}
                  aria-expanded={deleting === p.id}
                  onClick={() => {
                    setDeleting((d) => (d === p.id ? null : p.id));
                  }}
                >
                  <Trash2 size={14} aria-hidden />
                </Button>
                {live && (
                  <div className="w-full space-y-1 rounded-md border border-line px-3 py-2">
                    <a
                      href={live.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                    >
                      {live.url}
                      <ExternalLink size={12} aria-hidden />
                    </a>
                    <AppStatus projectId={p.id} name={p.name} />
                  </div>
                )}
                {deleting === p.id && (
                  <DeleteProject
                    project={p}
                    activeRuns={own.filter((r) => r.stage !== 'done' && r.stage !== 'failed')}
                    onDone={() => {
                      setDeleting(null);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Inline confirmation: what goes, what stays, and why it may not be possible yet. */
function DeleteProject({
  project,
  activeRuns,
  onDone,
}: {
  project: ProjectDto;
  activeRuns: RunDto[];
  onDone: () => void;
}) {
  const { refresh } = useFactory();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteProject(project.id);
      await refresh();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <div
      role="group"
      aria-label={`Delete ${project.name}?`}
      className="basis-full space-y-2 rounded-md border border-bad/40 bg-bad/5 p-3 text-xs"
    >
      {activeRuns.length > 0 ? (
        <p>
          {project.name} has {activeRuns.length} {activeRuns.length === 1 ? 'run' : 'runs'} in
          progress. Stop {activeRuns.length === 1 ? 'it' : 'them'} first, then delete the project.
        </p>
      ) : (
        <p>
          Delete <strong>{project.name}</strong> from the factory? Its runs, history, previews and
          evidence are removed, and its live app stops and loses its data.
          {project.repoUrl ? ' The repository on GitHub is kept.' : ''}
        </p>
      )}
      <div className="flex items-center gap-2">
        <ErrorText error={error} />
        <Button size="sm" variant="secondary" className="ml-auto" onClick={onDone}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={busy || activeRuns.length > 0}
          onClick={() => {
            void remove();
          }}
        >
          {busy ? 'Deleting…' : 'Delete project'}
        </Button>
      </div>
    </div>
  );
}

export function RunList() {
  const { runs, refresh } = useFactory();
  const [showCleared, setShowCleared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cleared = runs.filter((r) => r.clearedAt !== null);
  const shown = showCleared ? runs : runs.filter((r) => r.clearedAt === null);
  const finished = shown.filter(
    (r) => r.clearedAt === null && (r.stage === 'done' || r.stage === 'failed'),
  );

  const clear = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.clearRuns();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Runs</CardTitle>
        <span className="text-xs text-fg-muted">{shown.length}</span>
        <div className="ml-auto flex items-center gap-1">
          {cleared.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={showCleared}
              onClick={() => {
                setShowCleared((v) => !v);
              }}
            >
              {showCleared ? 'Hide cleared' : `Show cleared (${String(cleared.length)})`}
            </Button>
          )}
          {finished.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              title="Hide done and failed runs from this list. They are kept, with their reports."
              onClick={() => {
                void clear();
              }}
            >
              Clear finished
            </Button>
          )}
        </div>
      </CardHeader>
      {error && (
        <div className="px-4 pt-2">
          <ErrorText error={error} />
        </div>
      )}
      {shown.length === 0 ? (
        <Empty>
          {runs.length === 0
            ? 'No runs yet. Describe an app above to start one.'
            : 'No runs in progress. Finished runs are cleared.'}
        </Empty>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((r) => (
            <li key={r.id}>
              <RunLink
                id={r.id}
                className={cn(
                  'flex w-full items-center gap-3 px-4 py-3 hover:bg-muted/60',
                  r.clearedAt && 'opacity-60',
                )}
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
              </RunLink>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function Inbox() {
  const { notifications, refresh } = useFactory();
  const unread = notifications.filter((n) => !n.read);
  const markAll = async () => {
    await api.markRead('all');
    await refresh();
  };
  const clearAll = async () => {
    await api.clearNotifications();
    await refresh();
  };
  return (
    <Card id="inbox">
      <CardHeader>
        <CardTitle>Inbox</CardTitle>
        <div className="ml-auto flex items-center gap-1">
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
          {notifications.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              title="Remove every message from the inbox"
              onClick={() => {
                void clearAll();
              }}
            >
              Clear all
            </Button>
          )}
        </div>
      </CardHeader>
      {notifications.length === 0 ? (
        <Empty>Nothing needs you right now.</Empty>
      ) : (
        <ul className="max-h-80 divide-y divide-line overflow-y-auto">
          {notifications.slice(0, 30).map((n) => (
            <li key={n.id}>
              {n.runId ? (
                <RunLink
                  id={n.runId}
                  onClick={() => {
                    if (!n.read) void api.markRead([n.id]).then(refresh);
                  }}
                  className={cn(
                    'block w-full px-4 py-2.5 text-sm hover:bg-muted/60',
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
                </RunLink>
              ) : (
                <div className={cn('px-4 py-2.5 text-sm', !n.read && 'font-medium')}>
                  <span className="flex items-start gap-2">
                    {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" />}
                    <span className="flex-1">{n.title}</span>
                    <span className="shrink-0 text-xs font-normal text-fg-muted">
                      {timeAgo(n.createdAt)}
                    </span>
                  </span>
                </div>
              )}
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

export function Team() {
  const { agents } = useFactory();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team</CardTitle>
        <Link href="/" className="text-xs text-accent hover:underline">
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
