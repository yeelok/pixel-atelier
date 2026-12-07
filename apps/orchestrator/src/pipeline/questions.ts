import { QuestionRound } from '@pixel-atelier/events';
import { z } from 'zod';

import type { Store } from '../db/store.js';

/** The PM's question rounds for a run, oldest first (FR-033). */
const key = (runId: string) => `questions:${runId}`;

export async function loadRounds(store: Store, runId: string): Promise<QuestionRound[]> {
  const parsed = z.array(QuestionRound).safeParse(await store.getKv<unknown>(key(runId)));
  return parsed.success ? parsed.data : [];
}

export async function saveRounds(
  store: Store,
  runId: string,
  rounds: QuestionRound[],
): Promise<void> {
  await store.setKv(key(runId), rounds);
}

/** An answer that doesn't fit the questions: the owner gets a 400 with the reason. */
export class BadAnswersError extends Error {
  readonly statusCode = 400;
}
