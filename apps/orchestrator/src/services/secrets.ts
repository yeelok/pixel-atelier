import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import type { Store } from '../db/store.js';

/** Env var names a project secret may use (no overriding factory variables). */
export const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const RESERVED = new Set([
  'PATH',
  'HOME',
  'PORT',
  'NODE_ENV',
  'CI',
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
]);

/**
 * AES-256-GCM encryption for per-project secrets stored in Postgres (NFR-007).
 * The 32-byte master key lives in a file on the VM, never in the database.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error('secrets key must be 32 bytes');
    this.key = key;
  }

  /** Accepts 64 hex chars or base64 of 32 bytes. */
  static fromText(text: string): SecretBox {
    const t = text.trim();
    const buf = /^[0-9a-f]{64}$/i.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64');
    return new SecretBox(buf);
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [
      'v1',
      iv.toString('base64'),
      cipher.getAuthTag().toString('base64'),
      data.toString('base64'),
    ].join(':');
  }

  decrypt(text: string): string {
    const [v, iv, tag, data] = text.split(':');
    if (v !== 'v1' || !iv || !tag || data === undefined) throw new Error('bad secret format');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString(
      'utf8',
    );
  }
}

export class SecretsService {
  constructor(
    private readonly store: Store,
    private readonly box: SecretBox | null,
  ) {}

  get enabled(): boolean {
    return this.box !== null;
  }

  async set(projectId: string, name: string, value: string): Promise<void> {
    if (!this.box) throw new Error('secrets are disabled: no SECRETS_KEY_FILE configured');
    if (!SECRET_NAME.test(name) || RESERVED.has(name))
      throw new Error(`invalid secret name: ${name}`);
    await this.store.putSecret(projectId, name, this.box.encrypt(value));
  }

  async names(projectId: string): Promise<string[]> {
    return (await this.store.listSecrets(projectId)).map((s) => s.name).sort();
  }

  async remove(projectId: string, name: string): Promise<void> {
    await this.store.deleteSecret(projectId, name);
  }

  /** Decrypted env for this project's containers only. */
  async env(projectId: string): Promise<Record<string, string>> {
    if (!this.box) return {};
    const out: Record<string, string> = {};
    for (const s of await this.store.listSecrets(projectId)) {
      out[s.name] = this.box.decrypt(s.ciphertext);
    }
    return out;
  }
}
