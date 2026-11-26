/**
 * Atlassian Document Format → plain text.
 *
 * The plain text is the single "normalised text" every other step works on:
 * the pre-filter scans it, the extractor sees it, and the verifier checks that
 * quotes appear in it verbatim. Offsets everywhere refer to this string.
 */

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: unknown[];
}

const BLOCK = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'listItem',
  'bulletList',
  'orderedList',
  'panel',
  'rule',
  'table',
  'tableRow',
  'tableCell',
  'tableHeader',
  'mediaSingle',
  'expand',
  'nestedExpand',
  'decisionList',
  'decisionItem',
  'taskList',
  'taskItem',
]);

/** Convert an ADF document (or a plain string, for legacy/plain comments) to plain text. */
export function adfToText(doc: AdfNode | string | null | undefined): string {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc;
  const out: string[] = [];
  walk(doc, out);
  // Collapse runs of blank lines introduced by nested blocks, trim edges.
  return out.join('').replace(/\n{3,}/g, '\n\n').trim();
}

function walk(node: AdfNode, out: string[]): void {
  switch (node.type) {
    case 'text':
      out.push(node.text ?? '');
      return;
    case 'hardBreak':
      out.push('\n');
      return;
    case 'mention': {
      const t = (node.attrs?.text as string | undefined) ?? '';
      out.push(t.startsWith('@') ? t : `@${t || 'user'}`);
      return;
    }
    case 'emoji':
      out.push((node.attrs?.text as string | undefined) ?? (node.attrs?.shortName as string | undefined) ?? '');
      return;
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      out.push((node.attrs?.url as string | undefined) ?? '');
      if (node.type !== 'inlineCard') out.push('\n');
      return;
    case 'date': {
      const ts = Number(node.attrs?.timestamp);
      if (Number.isFinite(ts)) out.push(new Date(ts).toISOString().slice(0, 10));
      return;
    }
    case 'status':
      out.push((node.attrs?.text as string | undefined) ?? '');
      return;
    case 'media':
    case 'mediaGroup':
      return;
    default:
      break;
  }
  if (node.type === 'listItem') out.push('- ');
  for (const child of node.content ?? []) walk(child, out);
  if (BLOCK.has(node.type) && node.type !== 'listItem') out.push('\n');
  if (node.type === 'listItem') out.push('\n');
}

/**
 * Whitespace-normalise text and keep a map back to the original offsets.
 * Used by the verifier: quotes are compared after normalising both sides.
 */
export function normaliseWithMap(text: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  let prevSpace = true;
  for (let i = 0; i < text.length; i++) {
    let ch = text[i]!;
    // Typographic quotes/dashes → ASCII so "we’ll" matches "we'll".
    if (ch === '‘' || ch === '’' || ch === 'ʼ') ch = "'";
    else if (ch === '“' || ch === '”') ch = '"';
    else if (ch === '–' || ch === '—') ch = '-';
    else if (ch === ' ') ch = ' ';
    if (/\s/.test(ch)) {
      if (prevSpace) continue;
      norm += ' ';
      map.push(i);
      prevSpace = true;
    } else {
      norm += ch;
      map.push(i);
      prevSpace = false;
    }
  }
  if (norm.endsWith(' ')) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map };
}

export function normalise(text: string): string {
  return normaliseWithMap(text).norm;
}
