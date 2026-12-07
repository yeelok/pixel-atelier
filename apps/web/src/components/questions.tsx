'use client';

import type { Answer, Question, QuestionRound, RunDetailDto } from '@pixel-atelier/events';
import { Check, ChevronDown, ExternalLink, Lightbulb, Send, Star } from 'lucide-react';
import { useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';

import { Badge, Button, Card, ErrorText, Input, Textarea } from './ui';

const KIND = {
  functional: { label: 'Feature', hint: 'What the app does' },
  non_functional: { label: 'Quality', hint: 'How well it does it' },
} as const;

const recommended = (q: Question) => q.options.filter((o) => o.recommended).map((o) => o.id);

/**
 * The PM's questions before the spec (FR-033): one card per question with the PM's pick
 * already chosen, so the owner only changes what they disagree with.
 */
export function QuestionsPanel({
  run,
  round,
  onDone,
}: {
  run: RunDetailDto;
  round: QuestionRound;
  onDone: () => Promise<void>;
}) {
  const [picks, setPicks] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(round.questions.map((q) => [q.id, recommended(q)])),
  );
  const [other, setOther] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answers: Answer[] = round.questions.map((q) => {
    const said = other[q.id]?.trim();
    return { id: q.id, choices: picks[q.id] ?? [], ...(said && { other: said }) };
  });
  const missing = answers.filter((a) => a.choices.length === 0 && !a.other).length;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const more = notes.trim();
      await api.answerQuestions(run.id, { answers, ...(more && { notes: more }) });
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <Card className="overflow-hidden" data-testid="questions">
      <div className="space-y-1 border-b border-line bg-gate/10 px-4 py-3">
        <p className="flex items-center gap-2 font-semibold">
          The PM has {round.questions.length} question{round.questions.length === 1 ? '' : 's'}
          {round.round > 1 && <Badge tone="gate">Round {round.round}</Badge>}
        </p>
        {round.intro && <p className="text-sm">{round.intro}</p>}
        <p className="text-xs text-fg-muted">
          <Star size={12} className="mr-1 inline text-gate" aria-hidden />
          The PM&apos;s pick is already chosen. Change only what you disagree with.
        </p>
      </div>
      <ol className="divide-y divide-line">
        {round.questions.map((q, i) => (
          <QuestionCard
            key={q.id}
            runId={run.id}
            n={i + 1}
            q={q}
            picked={picks[q.id] ?? []}
            other={other[q.id] ?? ''}
            onPick={(id) => {
              setPicks((p) => {
                const cur = p[q.id] ?? [];
                const next = q.multiple
                  ? cur.includes(id)
                    ? cur.filter((x) => x !== id)
                    : [...cur, id]
                  : [id];
                return { ...p, [q.id]: next };
              });
              if (!q.multiple) setOther((o) => ({ ...o, [q.id]: '' }));
            }}
            onOther={(text) => {
              setOther((o) => ({ ...o, [q.id]: text }));
              if (!q.multiple && text.trim()) setPicks((p) => ({ ...p, [q.id]: [] }));
            }}
          />
        ))}
      </ol>
      <div className="space-y-1.5 border-t border-line px-4 py-4">
        <label htmlFor="question-notes" className="block text-sm font-semibold">
          Anything else?
        </label>
        <p className="text-xs text-fg-muted">Add more requirements in your own words. Optional.</p>
        <Textarea
          id="question-notes"
          rows={3}
          maxLength={4000}
          placeholder="e.g. It should work in English and Japanese."
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        <span className="text-xs text-fg-muted">
          {missing ? `${String(missing)} still need an answer` : 'All answered'}
        </span>
        <ErrorText error={error} />
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={busy}
          onClick={() => {
            setPicks(Object.fromEntries(round.questions.map((q) => [q.id, recommended(q)])));
            setOther({});
          }}
        >
          Use all suggested
        </Button>
        <Button disabled={busy || missing > 0} onClick={() => void send()}>
          <Send size={16} aria-hidden /> Send answers
        </Button>
      </div>
    </Card>
  );
}

function QuestionCard({
  runId,
  n,
  q,
  picked,
  other,
  onPick,
  onOther,
}: {
  runId: string;
  n: number;
  q: Question;
  picked: string[];
  other: string;
  onPick: (id: string) => void;
  onOther: (text: string) => void;
}) {
  const [typing, setTyping] = useState(other.length > 0);
  const pick = q.options.find((o) => o.recommended);
  return (
    <li className="space-y-3 px-4 py-4" aria-label={`${q.id}: ${q.question}`}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-sm font-semibold text-accent">
          {n}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={q.kind === 'functional' ? 'active' : 'neutral'} title={KIND[q.kind].hint}>
              {KIND[q.kind].label}
            </Badge>
            <span className="text-xs text-fg-muted">{q.topic}</span>
          </div>
          <p className="text-base font-semibold">{q.question}</p>
          {q.why && (
            <p className="flex items-start gap-1.5 text-sm text-fg-muted">
              <Lightbulb size={14} className="mt-0.5 shrink-0 text-gate" aria-hidden />
              <span>
                {pick && !q.multiple && <>PM suggests &ldquo;{pick.label}&rdquo;: </>}
                {q.why}
              </span>
            </p>
          )}
        </div>
      </div>

      {q.visual && <Visual runId={runId} file={q.visual.file} caption={q.visual.caption} />}

      <div
        role={q.multiple ? 'group' : 'radiogroup'}
        aria-label={q.question}
        className="grid gap-2 sm:grid-cols-2"
      >
        {q.options.map((o) => {
          const on = picked.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              role={q.multiple ? 'checkbox' : 'radio'}
              aria-checked={on}
              onClick={() => {
                onPick(o.id);
              }}
              className={cn(
                'flex items-start gap-2 rounded-lg border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent',
                on ? 'border-accent bg-accent/10' : 'border-line hover:bg-muted',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex size-5 shrink-0 items-center justify-center border',
                  q.multiple ? 'rounded' : 'rounded-full',
                  on ? 'border-accent bg-accent text-accent-fg' : 'border-line',
                )}
                aria-hidden
              >
                {on && <Check size={12} />}
              </span>
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {o.label}
                  {o.recommended && (
                    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-gate">
                      <Star size={11} aria-hidden /> Suggested
                    </span>
                  )}
                </span>
                {o.detail && <span className="block text-xs text-fg-muted">{o.detail}</span>}
              </span>
            </button>
          );
        })}
      </div>

      {typing ? (
        <Input
          autoFocus={other.length === 0}
          aria-label={`${q.id}: in your own words`}
          placeholder="In your own words"
          value={other}
          onChange={(e) => {
            onOther(e.target.value);
          }}
        />
      ) : (
        <button
          type="button"
          className="text-xs text-accent hover:underline"
          onClick={() => {
            setTyping(true);
          }}
        >
          Something else…
        </button>
      )}
    </li>
  );
}

/** The PM's picture: an image, or a small page in a sandbox with no network (ADR-0011). */
function Visual({ runId, file, caption }: { runId: string; file: string; caption: string }) {
  const src = api.questionFileUrl(runId, file);
  const page = file.endsWith('.html');
  return (
    <figure className="space-y-1">
      {page ? (
        <iframe
          src={src}
          title={caption || 'Picture from the PM'}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          className="h-72 w-full rounded-md border border-line bg-white"
        />
      ) : (
        <a href={src} target="_blank" rel="noreferrer" title="Open bigger">
          <img
            src={src}
            alt={caption || 'Picture from the PM'}
            className="max-h-72 w-auto max-w-full rounded-md border border-line bg-white"
          />
        </a>
      )}
      <figcaption className="flex items-center gap-2 text-xs text-fg-muted">
        {caption}
        <a
          href={src}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-accent hover:underline"
        >
          Open bigger <ExternalLink size={11} aria-hidden />
        </a>
      </figcaption>
    </figure>
  );
}

/** What the owner answered, shown at the spec gate so the spec can be checked against it. */
export function AnswersSummary({ rounds }: { rounds: QuestionRound[] }) {
  const [open, setOpen] = useState(false);
  const answered = rounds.filter((r) => r.answers);
  const rows = answered.flatMap((r) =>
    r.questions.map((q) => {
      const a = r.answers?.find((x) => x.id === q.id);
      const labels = q.options.filter((o) => a?.choices.includes(o.id)).map((o) => o.label);
      if (a?.other) labels.push(`“${a.other}”`);
      return { key: `${String(r.round)}-${q.id}`, q, answer: labels.join(', ') };
    }),
  );
  const notes = answered.map((r) => r.notes).filter(Boolean);
  if (rows.length === 0) return null;
  return (
    <Card className="px-4 py-3" data-testid="answers">
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-sm font-semibold"
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <ChevronDown
          size={14}
          aria-hidden
          className={cn('transition-transform', !open && '-rotate-90')}
        />
        Your answers ({rows.length})
      </button>
      {open && (
        <dl className="mt-2 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {rows.map((r) => (
            <div key={r.key} className="contents">
              <dt className="text-fg-muted">
                <span className="mr-1 text-xs">{KIND[r.q.kind].label}</span>
                {r.q.question}
              </dt>
              <dd className="font-medium">{r.answer}</dd>
            </div>
          ))}
          {notes.map((n, i) => (
            <div key={`notes-${String(i)}`} className="contents">
              <dt className="text-fg-muted">Your extra requirements</dt>
              <dd className="font-medium whitespace-pre-wrap">{n}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}
