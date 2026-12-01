import { describe, expect, it } from 'vitest';
import { asksAboutCommitment, matchInquiry, topicTokens } from '../src/inquiry.js';

const LEDGER = [
  { id: 'export', text: 'The new bulk export engine ships in Q1, and it removes the 50k row limit entirely. CSV export times out above 50k rows. Bulk export v2' },
  { id: 's3', text: 'scheduled S3 exports are part of the export overhaul, which is planned for Q1 2027. Scheduled exports to customer S3 buckets. Bulk export v2' },
  { id: 'saml', text: 'This is fixed in the 3.2 release, which is scheduled for mid-December. SAML login loop on Safari. SSO & SCIM hardening' },
  { id: 'scim', text: "The SCIM fix will be in 3.3. SCIM deprovisioning is delayed by up to 24h. SSO & SCIM hardening" },
];

describe('asksAboutCommitment', () => {
  it.each([
    'Hi, your team promised the new export engine in Q1. Is that still happening?',
    'You said the Safari login fix would be in 3.2. Any update?',
    'We were told SCIM would be fixed. When will it ship?',
    'Just following up on the export limit.',
    "What's the status on the column mapping?",
    'Has the webhook fix been released?',
  ])('asks: %s', (t) => expect(asksAboutCommitment(t)).toBe(true));
  it.each([
    'Our exports are failing above 50k rows, please help.',
    'Thanks, that worked!',
    'Please reset my password.',
  ])('does not ask: %s', (t) => expect(asksAboutCommitment(t)).toBe(false));
});

describe('matchInquiry', () => {
  it('finds the export engine promise from a natural customer email', () => {
    const m = matchInquiry('Hi, your team promised the new export engine in Q1. Our month-end reporting depends on it. Is that still happening?', LEDGER);
    expect(m[0]?.id).toBe('export');
    expect(m[0]?.matchedOn).toEqual(expect.arrayContaining(['engine', 'export']));
  });
  it('finds the SAML/Safari promise', () => {
    const m = matchInquiry('You said the Safari login loop would be fixed in 3.2. Any update?', LEDGER);
    expect(m[0]?.id).toBe('saml');
  });
  it('finds SCIM, not SAML, for a deprovisioning question', () => {
    const m = matchInquiry('We were told SCIM deprovisioning would be fixed. When will it ship?', LEDGER);
    expect(m[0]?.id).toBe('scim');
  });
  it('returns nothing for an unrelated question (never guesses)', () => {
    expect(matchInquiry('When will the mobile app support dark mode?', LEDGER)).toEqual([]);
  });
  it('ignores filler words', () => {
    expect([...topicTokens('Hi, any update on this please? Thanks!')]).toEqual([]);
  });
});
