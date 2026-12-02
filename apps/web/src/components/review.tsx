'use client';

import type { InlineComment } from '@pixel-atelier/events';
import { MessageSquarePlus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { splitBlocks } from '@/lib/blocks';
import { cn } from '@/lib/cn';
import { parseDiff } from '@/lib/diff';

import { Button, Textarea } from './ui';

export type Comments = {
  list: InlineComment[];
  add: (c: InlineComment) => void;
  remove: (c: InlineComment) => void;
};

export type Finding = {
  file: string;
  line: number;
  severity: 'blocker' | 'major' | 'minor' | 'nit';
  comment: string;
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-doc space-y-3 text-sm leading-relaxed">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
}

/** A rendered Markdown document where every block can take an inline comment (FR-012). */
export function DocReview({
  artifactId,
  content,
  comments,
}: {
  artifactId: string;
  content: string;
  comments?: Comments;
}) {
  const blocks = useMemo(() => splitBlocks(content), [content]);
  return (
    <div className="space-y-1">
      {blocks.map((b) => (
        <div
          key={b.line}
          className="group relative rounded-md px-2 py-1 hover:bg-muted/40"
          data-line={b.line}
        >
          <Markdown text={b.text} />
          {comments && (
            <CommentSlot
              artifactId={artifactId}
              line={b.line}
              comments={comments}
              label={`Comment on line ${String(b.line)}`}
            />
          )}
        </div>
      ))}
    </div>
  );
}

function CommentSlot({
  artifactId,
  line,
  comments,
  label,
}: {
  artifactId: string;
  line: number;
  comments: Comments;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const here = comments.list.filter((c) => c.artifactId === artifactId && c.line === line);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => {
          setOpen(true);
        }}
        className="absolute top-1 -right-1 rounded p-1 text-fg-muted opacity-0 group-hover:opacity-100 hover:bg-muted hover:text-accent focus-visible:opacity-100"
      >
        <MessageSquarePlus size={15} aria-hidden />
      </button>
      {here.map((c, i) => (
        <div
          key={`${String(i)}-${c.text}`}
          className="mt-1 flex items-start gap-2 rounded-md border-l-2 border-gate bg-gate/10 px-3 py-1.5 font-sans text-sm"
        >
          <span className="flex-1 whitespace-pre-wrap">{c.text}</span>
          <button
            type="button"
            aria-label="Remove comment"
            onClick={() => {
              comments.remove(c);
            }}
            className="text-fg-muted hover:text-bad"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}
      {open && (
        <div className="mt-1 space-y-2 rounded-md border border-line bg-panel p-2 font-sans">
          <Textarea
            autoFocus
            rows={2}
            aria-label="Comment"
            placeholder="What should change here?"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
          />
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                setText('');
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!text.trim()}
              onClick={() => {
                comments.add({ artifactId, line, text: text.trim() });
                setOpen(false);
                setText('');
              }}
            >
              Add comment
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

const SEVERITY_STYLE: Record<Finding['severity'], string> = {
  blocker: 'border-bad bg-bad/10',
  major: 'border-bad/70 bg-bad/5',
  minor: 'border-warn bg-warn/10',
  nit: 'border-line bg-muted',
};

/** A unified diff with AI review notes and owner comments on lines (FR-013). */
export function DiffView({
  artifactId,
  content,
  findings = [],
  comments,
}: {
  artifactId: string;
  content: string;
  findings?: Finding[];
  comments?: Comments;
}) {
  const files = useMemo(() => parseDiff(content), [content]);
  const placed = new Set<Finding>();
  if (files.length === 0) return <p className="text-sm text-fg-muted">No code changes.</p>;
  return (
    <div className="space-y-4">
      {files.map((f) => {
        const forFile = findings.filter((x) => x.file === f.path || f.path.endsWith(`/${x.file}`));
        const unplaced = forFile.filter((x) => !f.lines.some((l) => l.newLine === x.line));
        unplaced.forEach((x) => placed.add(x));
        return (
          <div
            key={f.path}
            className="overflow-hidden rounded-md border border-line"
            data-testid="diff-file"
          >
            <div className="flex items-center justify-between bg-muted px-3 py-1.5 font-mono text-xs">
              <span className="truncate">{f.path}</span>
              <span>
                <span className="text-good">+{f.added}</span>{' '}
                <span className="text-bad">−{f.removed}</span>
              </span>
            </div>
            {unplaced.map((x, i) => (
              <FindingNote key={`u${String(i)}`} finding={x} />
            ))}
            <div className="overflow-x-auto font-mono text-xs leading-5">
              {f.lines.map((l) => {
                const notes = l.newLine === null ? [] : forFile.filter((x) => x.line === l.newLine);
                notes.forEach((x) => placed.add(x));
                return (
                  <div key={l.raw} className="group relative">
                    <div
                      className={cn(
                        'flex whitespace-pre',
                        l.kind === 'add' && 'bg-add',
                        l.kind === 'del' && 'bg-del',
                        l.kind === 'hunk' && 'bg-accent/5 text-fg-muted',
                        l.kind === 'meta' && 'text-fg-muted',
                      )}
                    >
                      <span className="w-10 shrink-0 pr-2 text-right text-fg-muted select-none">
                        {l.oldLine ?? ''}
                      </span>
                      <span className="w-10 shrink-0 pr-2 text-right text-fg-muted select-none">
                        {l.newLine ?? ''}
                      </span>
                      <span className="w-4 shrink-0 select-none">
                        {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}
                      </span>
                      <span className="pr-8">{l.text}</span>
                    </div>
                    {notes.map((x, i) => (
                      <FindingNote key={i} finding={x} />
                    ))}
                    {comments && l.kind !== 'hunk' && l.kind !== 'meta' && (
                      <CommentSlot
                        artifactId={artifactId}
                        line={l.raw}
                        comments={comments}
                        label={`Comment on ${f.path} line ${String(l.newLine ?? l.oldLine ?? '')}`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {findings
        .filter((x) => !placed.has(x))
        .map((x, i) => (
          <FindingNote key={`g${String(i)}`} finding={x} />
        ))}
    </div>
  );
}

function FindingNote({ finding }: { finding: Finding }) {
  return (
    <div
      className={cn(
        'mx-2 my-1 rounded-md border-l-2 px-3 py-1.5 font-sans text-xs',
        SEVERITY_STYLE[finding.severity],
      )}
    >
      <span className="mr-2 font-semibold uppercase">{finding.severity}</span>
      <span className="text-fg-muted">
        {finding.file}
        {finding.line ? `:${String(finding.line)}` : ''}
      </span>
      <p className="mt-0.5 text-sm whitespace-pre-wrap">{finding.comment}</p>
    </div>
  );
}
