/**
 * Split a Markdown document into top-level blocks (paragraphs, headings, lists, code fences) with
 * their starting line, so each block can carry inline comments (FR-012).
 */
export type DocBlock = { line: number; text: string };

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s/;

export function splitBlocks(markdown: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  let start = -1;
  let buf: string[] = [];
  let inFence = false;
  const flush = () => {
    if (buf.length) blocks.push({ line: start + 1, text: buf.join('\n') });
    buf = [];
    start = -1;
  };
  markdown.split('\n').forEach((line, i) => {
    if (!inFence && line.trim() === '') {
      flush();
      return;
    }
    // A heading always gets its own block.
    if (!inFence && HEADING.test(line)) {
      flush();
      blocks.push({ line: i + 1, text: line });
      return;
    }
    if (start < 0) start = i;
    buf.push(line);
    if (FENCE.test(line)) {
      inFence = !inFence;
      if (!inFence) flush();
    }
  });
  flush();
  return blocks;
}
