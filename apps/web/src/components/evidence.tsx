'use client';

import { EvidenceReport, type ArtifactDto, type EvidenceCheck } from '@pixel-atelier/events';
import { CircleAlert, CircleCheck, CircleHelp, ExternalLink, FlaskConical, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';

export function parseEvidence(artifact: ArtifactDto | undefined): EvidenceReport | null {
  if (!artifact) return null;
  try {
    const r = EvidenceReport.safeParse(JSON.parse(artifact.content));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

const STATUS = {
  passed: { icon: CircleCheck, label: 'Shown working', className: 'text-good' },
  failed: { icon: CircleAlert, label: 'Failed', className: 'text-bad' },
  tested: { icon: FlaskConical, label: 'Covered by tests', className: 'text-good' },
  not_checked: { icon: CircleHelp, label: 'Not checked', className: 'text-warn' },
} as const;

/** One line saying how the checks went, e.g. "3 of 4 criteria shown working, 1 not checked". */
export function evidenceSummary(r: EvidenceReport): string {
  const n = (s: EvidenceCheck['status']) => r.checks.filter((c) => c.status === s).length;
  const parts = [`${String(n('passed'))} of ${String(r.checks.length)} shown working`];
  if (n('failed')) parts.push(`${String(n('failed'))} failed`);
  if (n('tested')) parts.push(`${String(n('tested'))} covered by tests`);
  if (n('not_checked')) parts.push(`${String(n('not_checked'))} not checked`);
  return parts.join(', ');
}

/**
 * QA's evidence for the owner: per acceptance criterion, what was done in the app (input), what
 * came back (output) and screenshots. This is what the owner reviews instead of the code.
 */
export function EvidenceView({ runId, report }: { runId: string; report: EvidenceReport }) {
  const [zoom, setZoom] = useState<{ file: string; caption: string } | null>(null);
  return (
    <div className="space-y-3" data-testid="evidence">
      <p className="text-sm text-fg-muted">
        {evidenceSummary(report)} on the{' '}
        <a
          href={report.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-accent hover:underline"
        >
          {report.target === 'live' ? 'live app' : 'preview'}
          <ExternalLink size={12} aria-hidden />
        </a>
        .
      </p>
      <ol className="space-y-3">
        {report.checks.map((c, i) => {
          const s = STATUS[c.status];
          const Icon = s.icon;
          return (
            <li
              key={`${c.criterion}-${String(i)}`}
              className="rounded-md border border-line p-3"
              aria-label={`${c.criterion}: ${s.label}`}
            >
              <div className="flex items-start gap-2">
                <Icon size={16} className={cn('mt-0.5 shrink-0', s.className)} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {c.criterion} · {c.title}
                  </p>
                  {c.text && c.text !== c.title && (
                    <p className="text-xs text-fg-muted">{c.text}</p>
                  )}
                </div>
                <span className={cn('shrink-0 text-xs font-semibold', s.className)}>{s.label}</span>
              </div>
              {c.note && <p className="mt-2 text-xs text-fg-muted">{c.note}</p>}
              {c.tests && c.tests.length > 0 && (
                <p className="mt-1 text-xs text-fg-muted">
                  {c.status === 'tested' ? 'Passing tests: ' : 'Tests named: '}
                  {c.tests.map((t, j) => (
                    <span key={t}>
                      {j > 0 && ', '}
                      <code className="font-mono">{t}</code>
                    </span>
                  ))}
                </p>
              )}
              {c.steps.length > 0 && (
                <ol className="mt-2 space-y-1 border-l border-line pl-3 text-xs">
                  {c.steps.map((st, j) => (
                    <li key={j}>
                      <span className={st.ok ? '' : 'font-medium text-bad'}>
                        {st.ok ? '✓' : '✗'} {st.text}
                      </span>
                      {st.error && <p className="text-bad">{st.error}</p>}
                      {st.output && (
                        <pre className="mt-1 max-h-40 overflow-auto rounded bg-muted p-2 font-mono whitespace-pre-wrap">
                          {st.output}
                        </pre>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              {c.shots.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {c.shots.map((shot) => (
                    <button
                      key={shot.file}
                      type="button"
                      className="group text-left"
                      onClick={() => {
                        setZoom(shot);
                      }}
                      title="Enlarge"
                    >
                      <img
                        src={api.evidenceUrl(runId, shot.file)}
                        alt={`${c.criterion}: ${shot.caption}`}
                        className="h-36 w-auto rounded border border-line group-hover:border-accent"
                        loading="lazy"
                      />
                      <span className="text-xs text-fg-muted">{shot.caption}</span>
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {zoom && (
        <Lightbox
          runId={runId}
          shot={zoom}
          onClose={() => {
            setZoom(null);
          }}
        />
      )}
    </div>
  );
}

function Lightbox({
  runId,
  shot,
  onClose,
}: {
  runId: string;
  shot: { file: string; caption: string };
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-label={shot.caption}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-black/80 p-4"
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="Close"
        className="absolute top-3 right-3 rounded p-1 text-white hover:bg-white/10"
        onClick={onClose}
      >
        <X size={20} aria-hidden />
      </button>
      <img
        src={api.evidenceUrl(runId, shot.file)}
        alt={shot.caption}
        className="max-h-[85vh] max-w-full rounded"
      />
      <p className="text-sm text-white">{shot.caption}</p>
    </div>
  );
}
