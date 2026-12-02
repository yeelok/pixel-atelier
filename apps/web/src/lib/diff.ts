/** A unified diff split into files and lines, keeping each line's index in the raw text. */
export type DiffLine = {
  /** 1-based line in the raw diff (what inline comments reference). */
  raw: number;
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta';
  text: string;
  /** Line number in the new file, for add/ctx lines. */
  newLine: number | null;
  oldLine: number | null;
};

export type DiffFile = { path: string; lines: DiffLine[]; added: number; removed: number };

const SKIP = /^(--- |index |new file mode|deleted file mode|similarity index|rename (from|to) )/;

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let oldNo = 0;
  let newNo = 0;
  const raw = text.split('\n');
  raw.forEach((line, i) => {
    const n = i + 1;
    if (line.startsWith('diff --git ')) {
      const m = / b\/(.+)$/.exec(line);
      file = { path: m?.[1] ?? line, lines: [], added: 0, removed: 0 };
      files.push(file);
      return;
    }
    if (!file) return;
    if (line.startsWith('+++ ')) {
      const p = line.slice(4).replace(/^b\//, '');
      if (p !== '/dev/null') file.path = p;
      return;
    }
    if (SKIP.test(line)) return;
    if (line.startsWith('@@')) {
      const m = /-(\d+)(?:,\d+)? \+(\d+)/.exec(line);
      oldNo = Number(m?.[1] ?? 1);
      newNo = Number(m?.[2] ?? 1);
      file.lines.push({ raw: n, kind: 'hunk', text: line, newLine: null, oldLine: null });
      return;
    }
    if (line.startsWith('+')) {
      file.added++;
      file.lines.push({
        raw: n,
        kind: 'add',
        text: line.slice(1),
        newLine: newNo++,
        oldLine: null,
      });
    } else if (line.startsWith('-')) {
      file.removed++;
      file.lines.push({
        raw: n,
        kind: 'del',
        text: line.slice(1),
        newLine: null,
        oldLine: oldNo++,
      });
    } else if (line.startsWith('\\')) {
      file.lines.push({ raw: n, kind: 'meta', text: line, newLine: null, oldLine: null });
    } else if (line !== '' || i < raw.length - 1) {
      file.lines.push({
        raw: n,
        kind: 'ctx',
        text: line.slice(1),
        newLine: newNo++,
        oldLine: oldNo++,
      });
    }
  });
  return files;
}
