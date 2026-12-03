/**
 * Finds code comments added by a change, for the "no comments" coding rule. Reads the unified
 * diff of the run and looks at added lines in source files only (not docs, data or config).
 */

export type FoundComment = { file: string; line: number; text: string };

const SLASH =
  /\.(c|cc|cjs|cpp|cs|css|go|h|java|js|jsx|kt|less|mjs|mts|cts|php|rs|scss|swift|ts|tsx|vue|svelte)$/;
const HASH = /\.(py|rb|sh|bash|zsh|ps1|r|pl)$|(^|\/)(Dockerfile|Makefile)$/;
const MARKUP = /\.(html|htm|vue|svelte|xml|astro)$/;
const SKIP = /(^|\/)(node_modules|dist|build|vendor|\.next|coverage)\/|\.min\.(js|css)$|\.d\.ts$/;

/** Comments that tools need: lint and type directives, shebangs, source maps, pragmas. */
const DIRECTIVE =
  /^(\/\/|\/\*|#)\s*(eslint|@ts-|prettier-ignore|istanbul|c8|@vitest|@jest|@jsx|webpack|vite-ignore|sourceMappingURL|#\s*sourceMappingURL|noqa|type:\s*ignore|pragma|pylint|fmt:|rubocop|shellcheck|-\*-|frozen_string_literal|<reference)/;

/** Text before a trailing `//`, when the `//` is not inside a string or a URL. */
function trailingSlash(code: string): number {
  let quote: string | null = null;
  for (let i = 0; i < code.length - 1; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '/' && code[i + 1] === '/' && i > 0 && /\s/.test(code[i - 1] ?? '')) return i;
    else if (ch === '/' && code[i + 1] === '*' && i > 0 && /\s/.test(code[i - 1] ?? '')) return i;
  }
  return -1;
}

function commentIn(file: string, raw: string): string | null {
  const line = raw.trim();
  if (!line) return null;
  if (line.startsWith('#!')) return null;
  if (SLASH.test(file)) {
    if (line.startsWith('//') || line.startsWith('/*')) return DIRECTIVE.test(line) ? null : line;
    if (/^\*(\s|\/|$)/.test(line)) return line;
    const at = trailingSlash(line);
    if (at > 0) {
      const tail = line.slice(at);
      return DIRECTIVE.test(tail) ? null : tail;
    }
  }
  if (HASH.test(file) && line.startsWith('#')) return DIRECTIVE.test(line) ? null : line;
  if (MARKUP.test(file) && line.includes('<!--')) return line.slice(line.indexOf('<!--'));
  return null;
}

export function findComments(diff: string): FoundComment[] {
  const out: FoundComment[] = [];
  let file: string | null = null;
  let line = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) {
      const path = raw.slice(4).replace(/^b\//, '');
      file = path === '/dev/null' || SKIP.test(path) ? null : path;
      continue;
    }
    if (raw.startsWith('--- ')) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (!file) continue;
    if (raw.startsWith('+')) {
      const found = commentIn(file, raw.slice(1));
      if (found) out.push({ file, line, text: found.slice(0, 120) });
      line++;
    } else if (raw.startsWith(' ')) {
      line++;
    }
  }
  return out;
}
