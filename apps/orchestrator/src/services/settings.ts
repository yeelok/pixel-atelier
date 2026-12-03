import { SettingsDto, type ModelStage, type SettingsInput } from '@pixel-atelier/events';

import type { Store } from '../db/store.js';

const KEY = 'settings';

/** Owner settings: agent models per stage, which gates ask the owner, coding rules. */
export class SettingsService {
  constructor(private readonly store: Store) {}

  async get(): Promise<SettingsDto> {
    const raw = await this.store.getKv<unknown>(KEY);
    const parsed = SettingsDto.safeParse(raw ?? {});
    return parsed.success ? parsed.data : SettingsDto.parse({});
  }

  async put(input: SettingsInput): Promise<SettingsDto> {
    const next = SettingsDto.parse(input);
    await this.store.setKv(KEY, next);
    return next;
  }

  /** The model for a stage's agent, or undefined for the runtime's default. */
  async model(stage: ModelStage): Promise<string | undefined> {
    return (await this.get()).models[stage] ?? undefined;
  }
}
