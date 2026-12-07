import { z } from 'zod';

/**
 * The PM's questions to the owner before writing the spec (FR-033, ADR-0011): short questions
 * with options, one recommended, and an optional picture. The owner answers with clicks.
 */

/** A picture the PM made for a question: an SVG or PNG image, or a small HTML page. */
export const QuestionVisual = z.object({
  /** File name under `.pixel-atelier/questions/` (as written) or the run's stored copy. */
  file: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}\.(svg|png|jpg|html)$/, {
    message: 'a file name like "q1-flow.svg": lowercase letters, digits and dashes',
  }),
  caption: z.string().trim().max(120).default(''),
});
export type QuestionVisual = z.infer<typeof QuestionVisual>;

export const QuestionOption = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,20}$/),
  /** A few words. */
  label: z.string().trim().min(1).max(80),
  /** One short line: what it means or costs. */
  detail: z.string().trim().max(200).default(''),
  recommended: z.boolean().default(false),
});
export type QuestionOption = z.infer<typeof QuestionOption>;

export const Question = z
  .object({
    id: z.string().regex(/^Q[0-9]{1,2}$/),
    /** Functional: what the app does. Non-functional: how well (speed, privacy, devices, cost). */
    kind: z.enum(['functional', 'non_functional']),
    /** One or two words, e.g. "Sign-in". */
    topic: z.string().trim().min(1).max(40),
    question: z.string().trim().min(1).max(200),
    /** Why the PM asks, in one short line. */
    why: z.string().trim().max(200).default(''),
    options: z.array(QuestionOption).min(2).max(5),
    /** The owner may pick more than one option. */
    multiple: z.boolean().default(false),
    visual: QuestionVisual.optional(),
  })
  .refine((q) => q.options.filter((o) => o.recommended).length >= 1, {
    message: 'mark at least one option "recommended": true',
  })
  .refine((q) => q.multiple || q.options.filter((o) => o.recommended).length === 1, {
    message: 'a single-choice question has exactly one recommended option',
  })
  .refine((q) => new Set(q.options.map((o) => o.id)).size === q.options.length, {
    message: 'option ids must be different',
  });
export type Question = z.infer<typeof Question>;

/** `.pixel-atelier/questions.json`, written by the PM. */
export const QuestionsFile = z
  .object({
    /** One short line above the questions. */
    intro: z.string().trim().max(200).default(''),
    questions: z.array(Question).min(1).max(8),
  })
  .refine((f) => new Set(f.questions.map((q) => q.id)).size === f.questions.length, {
    message: 'question ids must be different',
  });
export type QuestionsFile = z.infer<typeof QuestionsFile>;

/** The owner's answer to one question: the options picked, and their own words if any. */
export const Answer = z.object({
  id: z.string(),
  choices: z.array(z.string()).max(5).default([]),
  other: z.string().trim().max(1000).optional(),
});
export type Answer = z.infer<typeof Answer>;

export const AnswerQuestionsRequest = z.object({
  answers: z.array(Answer).max(8),
  /** More requirements in the owner's own words, beyond the questions. */
  notes: z.string().trim().max(4000).optional(),
});
export type AnswerQuestionsRequest = z.infer<typeof AnswerQuestionsRequest>;

/** One round of questions, and the owner's answers once given. */
export const QuestionRound = z.object({
  round: z.int().positive(),
  intro: z.string(),
  questions: z.array(Question),
  askedAt: z.iso.datetime(),
  answers: z.array(Answer).nullable(),
  /** The owner's extra requirements sent with the answers; empty if none. */
  notes: z.string().default(''),
  answeredAt: z.iso.datetime().nullable(),
});
export type QuestionRound = z.infer<typeof QuestionRound>;

/** Every question needs a picked option or the owner's own words; picks must be real options. */
export function checkAnswers(questions: Question[], answers: Answer[]): string | null {
  for (const q of questions) {
    const a = answers.find((x) => x.id === q.id);
    if (!a || (a.choices.length === 0 && !a.other)) return `${q.id} has no answer`;
    const ids = new Set(q.options.map((o) => o.id));
    if (a.choices.some((c) => !ids.has(c))) return `${q.id} has an unknown option`;
    if (!q.multiple && a.choices.length > 1) return `${q.id} takes one option`;
  }
  return null;
}
