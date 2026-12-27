export type MarkdownInlineNode =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: MarkdownInlineNode[] }
  | { type: 'em'; children: MarkdownInlineNode[] }
  | { type: 'code'; value: string }
  | { type: 'break' };

export type MarkdownBlockNode =
  | { type: 'paragraph'; inlines: MarkdownInlineNode[] }
  | { type: 'unordered_list'; items: MarkdownInlineNode[][] }
  | { type: 'ordered_list'; start: number; items: MarkdownInlineNode[][] };

const UNORDERED_ITEM_PATTERN = /^\s*[-*]\s+(.*)$/;
const ORDERED_ITEM_PATTERN = /^\s*(\d+)\.\s+(.*)$/;

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9]/.test(char);
}

function appendText(nodes: MarkdownInlineNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === 'text') {
    last.value += value;
  } else {
    nodes.push({ type: 'text', value });
  }
}

/**
 * Finds a matching closing delimiter starting after `startIdx`, ignoring empty spans
 * and whitespace immediately before the closing marker.
 */
function findClosingDelimiter(
  input: string,
  startIdx: number,
  delimiter: string,
  requireWordBoundary: boolean,
): number {
  let idx = startIdx;
  while (idx <= input.length - delimiter.length) {
    if (input.startsWith(delimiter, idx)) {
      const prev = input[idx - 1];
      const next = input[idx + delimiter.length];
      const validEnd =
        idx > startIdx &&
        prev !== undefined &&
        !/\s/.test(prev) &&
        (!requireWordBoundary || !isWordChar(next));
      // When scanning for single `*` or `_`, skip doubled markers like `**` or `__`.
      const isDoubled = delimiter.length === 1 && (next === delimiter || prev === delimiter);
      if (validEnd && !isDoubled) {
        return idx;
      }
    }
    idx++;
  }
  return -1;
}

/**
 * Parses inline Markdown (bold, italic, inline code, and line breaks).
 * Unclosed markers (such as during incremental streaming) safely remain plain text.
 */
export function parseMarkdownInlines(input: string): MarkdownInlineNode[] {
  const nodes: MarkdownInlineNode[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (ch === '\n') {
      nodes.push({ type: 'break' });
      i++;
      continue;
    }

    // Inline code: `...`
    if (ch === '`') {
      const closeIdx = input.indexOf('`', i + 1);
      if (closeIdx > i + 1) {
        nodes.push({ type: 'code', value: input.slice(i + 1, closeIdx) });
        i = closeIdx + 1;
        continue;
      }
      appendText(nodes, ch);
      i++;
      continue;
    }

    // Bold: **...** or __...__
    if (input.startsWith('**', i) || input.startsWith('__', i)) {
      const delim = input.slice(i, i + 2);
      const next = input[i + 2];
      const prev = input[i - 1];
      const wordOk = delim === '**' || !isWordChar(prev);
      if (wordOk && next !== undefined && !/\s/.test(next)) {
        const closeIdx = findClosingDelimiter(input, i + 2, delim, delim === '__');
        if (closeIdx !== -1) {
          nodes.push({
            type: 'strong',
            children: parseMarkdownInlines(input.slice(i + 2, closeIdx)),
          });
          i = closeIdx + 2;
          continue;
        }
      }
      appendText(nodes, delim);
      i += 2;
      continue;
    }

    // Italic: *...* or _..._
    if (ch === '*' || ch === '_') {
      const next = input[i + 1];
      const prev = input[i - 1];
      const wordOk = ch === '*' || !isWordChar(prev);
      if (wordOk && next !== undefined && !/\s/.test(next) && next !== ch) {
        const closeIdx = findClosingDelimiter(input, i + 1, ch, ch === '_');
        if (closeIdx !== -1) {
          nodes.push({
            type: 'em',
            children: parseMarkdownInlines(input.slice(i + 1, closeIdx)),
          });
          i = closeIdx + 1;
          continue;
        }
      }
      appendText(nodes, ch);
      i++;
      continue;
    }

    appendText(nodes, ch);
    i++;
  }

  return nodes;
}

/**
 * Parses a safe subset of Markdown into block AST nodes suitable for React JSX rendering.
 * Never emits raw HTML, making it safe for untrusted restaurant/catalog text and streaming deltas.
 */
export function parseMarkdownBlocks(raw: string): MarkdownBlockNode[] {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlockNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Unordered list
    if (UNORDERED_ITEM_PATTERN.test(line)) {
      const items: MarkdownInlineNode[][] = [];
      while (i < lines.length) {
        const match = UNORDERED_ITEM_PATTERN.exec(lines[i]!);
        if (!match) break;
        items.push(parseMarkdownInlines(match[1] ?? ''));
        i++;
      }
      blocks.push({ type: 'unordered_list', items });
      continue;
    }

    // Ordered list
    const firstOrdered = ORDERED_ITEM_PATTERN.exec(line);
    if (firstOrdered) {
      const start = Number.parseInt(firstOrdered[1]!, 10) || 1;
      const items: MarkdownInlineNode[][] = [];
      while (i < lines.length) {
        const match = ORDERED_ITEM_PATTERN.exec(lines[i]!);
        if (!match) break;
        items.push(parseMarkdownInlines(match[2] ?? ''));
        i++;
      }
      blocks.push({ type: 'ordered_list', start, items });
      continue;
    }

    // Paragraph (consecutive non-blank, non-list lines joined with line breaks)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i]!;
      if (
        current.trim() === '' ||
        UNORDERED_ITEM_PATTERN.test(current) ||
        ORDERED_ITEM_PATTERN.test(current)
      ) {
        break;
      }
      paraLines.push(current);
      i++;
    }
    blocks.push({
      type: 'paragraph',
      inlines: parseMarkdownInlines(paraLines.join('\n')),
    });
  }

  return blocks;
}
