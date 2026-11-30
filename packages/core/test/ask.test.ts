import { describe, expect, it } from 'vitest';
import { asksNexura } from '../src/ask.js';

describe('asksNexura', () => {
  it.each(['#nexura what did we promise here and is it still true?', 'Hey /nexura check this', '@Nexura what did we promise', 'Nexura, is this still true?', 'nexura: review please', 'line one\n#nexura'])('asks: %s', (t) => {
    expect(asksNexura(t)).toBe(true);
  });
  it.each(['The nexura app is great', 'We promised Q1', 'mynexura', '', 'Nexuras are fine'])('does not ask: %s', (t) => {
    expect(asksNexura(t)).toBe(false);
  });
});
