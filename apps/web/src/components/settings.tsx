'use client';

import type { GatePolicy, ModelStage, SettingsDto } from '@pixel-atelier/events';
import { useEffect, useState } from 'react';

import { api } from '@/lib/api';

import { Button, Card, CardHeader, CardTitle, Empty, ErrorText, Input } from './ui';

const STAGES: { id: ModelStage; label: string; who: string }[] = [
  { id: 'spec', label: 'Spec', who: 'Product manager' },
  { id: 'design', label: 'Design', who: 'Architect' },
  { id: 'build', label: 'Build', who: 'Engineers' },
  { id: 'review', label: 'Review', who: 'Reviewer' },
  { id: 'qa', label: 'QA', who: 'QA' },
];

const ALIASES = ['opus', 'sonnet', 'haiku'];
const CUSTOM = '__custom';

const GATES: { id: keyof SettingsDto['gates']; label: string }[] = [
  { id: 'spec', label: 'Spec' },
  { id: 'design', label: 'Design' },
  { id: 'release', label: 'Release' },
];

const select =
  'h-9 w-full rounded-md border border-line bg-bg px-2 text-sm focus-visible:outline-2 focus-visible:outline-accent';

/** Factory settings: the model per stage, when gates ask the owner, and coding rules. */
export function Settings() {
  const [saved, setSaved] = useState<SettingsDto | null>(null);
  const [draft, setDraft] = useState<SettingsDto | null>(null);
  const [custom, setCustom] = useState<Partial<Record<ModelStage, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.settings().then(
      (s) => {
        setSaved(s);
        setDraft(s);
        setCustom(
          Object.fromEntries(
            STAGES.map((st) => {
              const m = s.models[st.id];
              return [st.id, Boolean(m && !ALIASES.includes(m))];
            }),
          ),
        );
      },
      (err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  }, []);

  if (!draft) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Settings</CardTitle>
        </CardHeader>
        {error ? (
          <div className="p-4">
            <ErrorText error={error} />
          </div>
        ) : (
          <Empty>Loading…</Empty>
        )}
      </Card>
    );
  }

  const change = (patch: Partial<SettingsDto>) => {
    setDraft({ ...draft, ...patch });
    setDone(false);
  };
  const setModel = (stage: ModelStage, model: string | null) => {
    change({ models: { ...draft.models, [stage]: model } });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const save = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const models = Object.fromEntries(
        Object.entries(draft.models).map(([k, v]) => [k, v?.trim() ? v.trim() : null]),
      );
      const next = await api.saveSettings({ ...draft, models });
      setSaved(next);
      setDraft(next);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
      </CardHeader>
      <form
        className="space-y-5 p-4 text-sm"
        onSubmit={(e) => {
          void save(e);
        }}
      >
        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium">AI model per stage</legend>
          <p className="text-xs text-fg-muted">
            Default uses the model the Claude CLI picks. A faster model saves usage on simple
            stages.
          </p>
          {STAGES.map((st) => {
            const value = draft.models[st.id] ?? null;
            const isCustom = custom[st.id] ?? false;
            return (
              <div key={st.id} className="grid grid-cols-[7rem_1fr] items-center gap-2">
                <label htmlFor={`model-${st.id}`} title={st.who}>
                  {st.label}
                </label>
                <div className="space-y-1">
                  <select
                    id={`model-${st.id}`}
                    className={select}
                    value={isCustom ? CUSTOM : (value ?? '')}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCustom({ ...custom, [st.id]: v === CUSTOM });
                      setModel(st.id, v === '' || v === CUSTOM ? null : v);
                    }}
                  >
                    <option value="">Default</option>
                    <option value="opus">Opus</option>
                    <option value="sonnet">Sonnet</option>
                    <option value="haiku">Haiku</option>
                    <option value={CUSTOM}>Model ID…</option>
                  </select>
                  {isCustom && (
                    <Input
                      aria-label={`${st.label} model ID`}
                      placeholder="e.g. claude-sonnet-5-5"
                      value={value ?? ''}
                      onChange={(e) => {
                        setModel(st.id, e.target.value.toLowerCase());
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium">When to ask you</legend>
          <p className="text-xs text-fg-muted">
            With &quot;When it matters&quot;, routine work goes on by itself. You are asked when the
            agents flag it, or when it is big or risky. You always see the QA evidence and the app.
          </p>
          {GATES.map((g) => (
            <div key={g.id} className="grid grid-cols-[7rem_1fr] items-center gap-2">
              <label htmlFor={`gate-${g.id}`}>{g.label} gate</label>
              <select
                id={`gate-${g.id}`}
                className={select}
                value={draft.gates[g.id]}
                onChange={(e) => {
                  change({ gates: { ...draft.gates, [g.id]: e.target.value as GatePolicy } });
                }}
              >
                <option value="auto">When it matters (AI decides)</option>
                <option value="always">Always ask me</option>
              </select>
            </div>
          ))}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium">Coding rules</legend>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={draft.rules.noComments}
              onChange={(e) => {
                change({ rules: { ...draft.rules, noComments: e.target.checked } });
              }}
            />
            <span>
              No comments in code
              <span className="block text-xs text-fg-muted">
                Engineers write self-explaining code; the review sends back any comment it finds.
              </span>
            </span>
          </label>
        </fieldset>

        <div className="flex items-center gap-3">
          <ErrorText error={error} />
          {done && !dirty && <span className="text-xs text-good">Saved</span>}
          <Button type="submit" size="sm" disabled={busy || !dirty} className="ml-auto">
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
