/** Small builders for Atlassian Document Format. */
export type AdfInline = Record<string, unknown>;
export type AdfBlock = Record<string, unknown>;
export const t = (text: string, marks?: { type: string; attrs?: Record<string, unknown> }[]): AdfInline => ({ type: 'text', text, ...(marks ? { marks } : {}) });
export const strong = (text: string) => t(text, [{ type: 'strong' }]);
export const em = (text: string) => t(text, [{ type: 'em' }]);
export const link = (text: string, href: string) => t(text, [{ type: 'link', attrs: { href } }]);
export const mention = (accountId: string) => ({ type: 'mention', attrs: { id: accountId } });
export const p = (...content: AdfInline[]): AdfBlock => ({ type: 'paragraph', content });
export const panel = (panelType: 'info' | 'note' | 'warning' | 'error' | 'success', ...content: AdfBlock[]): AdfBlock => ({ type: 'panel', attrs: { panelType }, content });
export const ol = (...items: AdfInline[][]): AdfBlock => ({ type: 'orderedList', content: items.map((c) => ({ type: 'listItem', content: [p(...c)] })) });
export const ul = (...items: AdfInline[][]): AdfBlock => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [p(...c)] })) });
export const doc = (...content: AdfBlock[]) => ({ type: 'doc', version: 1, content });

/** Plain text of an ADF tree (for tests and logs). */
export function adfPlain(node: unknown): string {
  const n = node as { type?: string; text?: string; attrs?: { id?: string }; content?: unknown[] };
  if (!n) return '';
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'mention') return `@${n.attrs?.id ?? ''}`;
  const inner = (n.content ?? []).map(adfPlain).join('');
  return ['paragraph', 'listItem'].includes(n.type ?? '') ? `${inner}\n` : inner;
}
