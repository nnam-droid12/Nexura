import { describe, expect, it } from 'vitest';
import { adfToText, normalise, normaliseWithMap } from '../src/adf.js';

describe('adfToText', () => {
  it('flattens paragraphs, mentions, hard breaks and lists', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hi ' }, { type: 'mention', attrs: { text: '@Dana' } }, { type: 'text', text: ',' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'The fix' }, { type: 'hardBreak' }, { type: 'text', text: 'ships in Q1.' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
      ],
    };
    expect(adfToText(doc)).toBe('Hi @Dana,\nThe fix\nships in Q1.\n- one');
  });
  it('passes through plain strings and handles null', () => {
    expect(adfToText('plain')).toBe('plain');
    expect(adfToText(null)).toBe('');
  });
  it('renders date nodes as ISO dates', () => {
    const ts = Date.UTC(2026, 11, 12);
    expect(adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'by ' }, { type: 'date', attrs: { timestamp: String(ts) } }] }] })).toBe('by 2026-12-12');
  });
});

describe('normalise', () => {
  it('collapses whitespace and unifies typographic punctuation', () => {
    expect(normalise('  We’ll   ship\n\n“soon” — really ')).toBe('We\'ll ship "soon" - really');
  });
  it('maps every normalised char back to the source', () => {
    const src = 'a  b\n c';
    const { norm, map } = normaliseWithMap(src);
    expect(norm).toBe('a b c');
    expect([...norm].map((_, i) => src[map[i]!])).toEqual(['a', ' ', 'b', '\n', 'c']);
  });
});
