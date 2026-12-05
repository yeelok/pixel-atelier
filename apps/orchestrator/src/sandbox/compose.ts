import { access } from 'node:fs/promises';
import { join } from 'node:path';

/** The file names `docker compose` looks for, in its own order of preference (ADR-0010). */
export const COMPOSE_FILES = [
  'compose.yaml',
  'compose.yml',
  'docker-compose.yaml',
  'docker-compose.yml',
] as const;

/** The service that serves the app when the manifest names none (ADR-0010). */
export const DEFAULT_SERVICE = 'app';

/** The app's compose file at the root of `dir`, or null when it ships only a Dockerfile. */
export async function findComposeFile(dir: string): Promise<string | null> {
  for (const file of COMPOSE_FILES) {
    const path = join(dir, file);
    try {
      await access(path);
      return path;
    } catch {
      // not this one
    }
  }
  return null;
}

/**
 * Service names from `docker compose config --services`. The CLI's warnings share the output;
 * they have spaces, which service names can't.
 */
export function composeServices(output: string): string[] {
  return output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[a-zA-Z0-9._-]+$/.test(l));
}

/** A YAML double-quoted scalar: JSON strings are valid ones. */
const q = (s: string) => JSON.stringify(s);

/**
 * The factory's compose override, layered over the app's own file with a second `-f`. The
 * service that serves the app gets the container name (so the factory finds it like a
 * Dockerfile app's container), the allocated host port, `PORT` and the app's settings. Every
 * other service loses its host ports and fixed container name, so a preview and the live app
 * run side by side. Settings are listed by name only: compose takes their values from its own
 * environment, so they never land in a file.
 */
export function composeOverride(o: {
  services: string[];
  service: string;
  name: string;
  hostPort: number;
  containerPort: number;
  envKeys: string[];
  labels: Record<string, string>;
  restart: boolean;
}): string {
  const lines = ['services:'];
  for (const s of o.services) {
    lines.push(`  ${q(s)}:`);
    if (s === o.service) {
      lines.push(
        `    container_name: ${q(o.name)}`,
        '    ports: !override',
        `      - ${q(`${String(o.hostPort)}:${String(o.containerPort)}`)}`,
        '    environment:',
        ...o.envKeys.map((k) => `      - ${q(k)}`),
        '    labels:',
        ...Object.entries(o.labels).map(([k, v]) => `      ${q(k)}: ${q(v)}`),
      );
    } else {
      lines.push(
        '    container_name: !reset null',
        '    ports: !reset []',
        '    labels:',
        `      ${q('pixel-atelier')}: ${q('app')}`,
      );
    }
    lines.push(`    restart: ${q(o.restart ? 'unless-stopped' : 'no')}`);
  }
  return `${lines.join('\n')}\n`;
}
