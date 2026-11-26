import { describe, expect, it } from 'vitest';
import { civilInZone } from '../src/civil.js';
import { findTemporalExpressions, resolveTemporal, type TemporalContext } from '../src/temporal.js';
import type { VersionInfo } from '../src/types.js';

// Wednesday 2026-11-25
const WED = '2026-11-25';
const ctx = (today = WED, extra: Partial<TemporalContext> = {}): TemporalContext => ({ today, ...extra });
const dateOf = (raw: string, c: TemporalContext = ctx()) => {
  const r = resolveTemporal(raw, c);
  return r.ok ? r.date : `FAIL:${r.reason}`;
};

const VERSIONS: VersionInfo[] = [
  { id: '1', name: '3.1', projectKey: 'PROD', releaseDate: '2026-10-01', released: true },
  { id: '2', name: '3.2', projectKey: 'PROD', releaseDate: '2026-12-15', released: false },
  { id: '3', name: 'v3.3', projectKey: 'PROD', releaseDate: '2027-01-20', released: false },
  { id: '4', name: 'Release 3.4', projectKey: 'PROD', releaseDate: null, released: false },
  { id: '5', name: '3.2', projectKey: 'MOB', releaseDate: '2026-12-01', released: false },
];

describe('weekdays', () => {
  it.each([
    ['by Friday', '2026-11-27'],
    ['on Monday', '2026-11-30'],
    ['Wednesday', WED], // same day → today
    ['this Friday', '2026-11-27'],
    ['next Friday', '2026-12-04'], // Friday of next calendar week
    ['next Monday', '2026-11-30'],
    ['before Friday', '2026-11-26'],
    ['by Sunday', '2026-11-29'],
  ])('%s → %s', (raw, want) => expect(dateOf(raw)).toBe(want));

  it('next <weekday> on a Sunday is the following week', () => {
    expect(dateOf('next Friday', ctx('2026-11-29'))).toBe('2026-12-04');
  });
});

describe('relative days, weeks, months', () => {
  it.each([
    ['today', WED],
    ['by EOD', WED],
    ['by close of business', WED],
    ['tomorrow', '2026-11-26'],
    ['this week', '2026-11-27'],
    ['by end of the week', '2026-11-27'],
    ['EOW', '2026-11-27'],
    ['next week', '2026-12-04'],
    ['early next week', '2026-12-04'],
    ['end of month', '2026-11-30'],
    ['by the end of this month', '2026-11-30'],
    ['next month', '2026-12-31'],
    ['in 3 days', '2026-11-28'],
    ['within 2 business days', '2026-11-27'],
    ['in two weeks', '2026-12-09'],
    ['in a week', '2026-12-02'],
    ['in a couple of days', '2026-11-27'],
    ['in 2 months', '2027-01-25'],
    ['end of year', '2026-12-31'],
    ['next year', '2027-12-31'],
  ])('%s → %s', (raw, want) => expect(dateOf(raw)).toBe(want));

  it('end of week on a Saturday is that day (never in the past)', () => {
    expect(dateOf('end of week', ctx('2026-11-28'))).toBe('2026-11-28');
  });
  it('month addition clamps to month end', () => {
    expect(dateOf('in 1 month', ctx('2027-01-31'))).toBe('2027-02-28');
  });
});

describe('quarters and halves', () => {
  it.each([
    ['in Q1', '2027-03-31'], // Q1 2026 already past → next occurrence
    ['Q4', '2026-12-31'], // current quarter counts
    ['Q2 2027', '2027-06-30'],
    ["Q3 '27", '2027-09-30'],
    ['2027-Q1', '2027-03-31'],
    ['2027 Q2', '2027-06-30'],
    ['this quarter', '2026-12-31'],
    ['next quarter', '2027-03-31'],
    ['EOQ', '2026-12-31'],
    ['H1', '2027-06-30'],
    ['H2 2027', '2027-12-31'],
  ])('%s → %s', (raw, want) => expect(dateOf(raw)).toBe(want));

  it('records the quarter label', () => {
    const r = resolveTemporal('ships in Q1', ctx());
    expect(r.ok && r.kind).toBe('quarter');
    expect(r.ok && r.quarter).toBe('2027-Q1');
  });
});

describe('explicit dates', () => {
  it.each([
    ['2026-12-12', '2026-12-12'],
    ['December 12', '2026-12-12'],
    ['Dec 12th', '2026-12-12'],
    ['12 December', '2026-12-12'],
    ['the 3rd of January', '2027-01-03'], // no year, past this year → next year
    ['March 5, 2027', '2027-03-05'],
    ['by Jan 10 2027', '2027-01-10'],
    ['13/12/2026', '2026-12-13'], // unambiguous DMY
    ['12/13', '2026-12-13'], // unambiguous MDY
    ['by March', '2027-03-31'], // latest reasonable reading
    ['early March', '2027-03-10'],
    ['mid-January', '2027-01-20'],
    ['late December', '2026-12-31'],
    ['before February', '2027-01-31'],
    ['in November', '2026-11-30'], // current month still counts
    ['by December 18', '2026-12-18'], // day beats month (regression: seed R-7)
    ['in March 2027', '2027-03-31'],
  ])('%s → %s', (raw, want) => expect(dateOf(raw)).toBe(want));

  it('ambiguous slash dates need a configured order', () => {
    expect(dateOf('04/05')).toBe('FAIL:ambiguous_date');
    expect(dateOf('04/05/2027', ctx(WED, { dateOrder: 'DMY' }))).toBe('2027-05-04');
    expect(dateOf('04/05/2027', ctx(WED, { dateOrder: 'MDY' }))).toBe('2027-04-05');
  });
  it('rejects impossible dates', () => {
    expect(dateOf('2026-02-30')).toBe('FAIL:invalid_date');
    expect(dateOf('February 30')).toBe('FAIL:invalid_date');
  });
  it('accepts 29 February in a leap year only', () => {
    expect(dateOf('February 29', ctx('2027-03-01'))).toBe('2028-02-29');
  });
  it('does not read "may" the modal verb as May', () => {
    expect(findTemporalExpressions('we may need more logs').length).toBe(0);
  });
});

describe('versions', () => {
  const vctx = ctx(WED, { versions: VERSIONS, projectKey: 'PROD' });
  it.each([
    ['fixed in 3.2', '2026-12-15'],
    ['in the 3.2 release', '2026-12-15'],
    ['version 3.3', '2027-01-20'], // matches "v3.3"
    ['v3.3', '2027-01-20'],
    ['3.2.0 release', '2026-12-15'],
  ])('%s → %s', (raw, want) => expect(dateOf(raw, vctx)).toBe(want));

  it('returns the version id and name', () => {
    const r = resolveTemporal('in the 3.2 release', vctx);
    expect(r.ok && [r.versionId, r.versionName, r.kind]).toEqual(['2', '3.2', 'version']);
  });
  it('prefers the linked project, else ambiguous', () => {
    expect(dateOf('in 3.2', ctx(WED, { versions: VERSIONS }))).toBe('FAIL:ambiguous_version');
    expect(dateOf('in 3.2', ctx(WED, { versions: VERSIONS, projectKey: 'MOB' }))).toBe('2026-12-01');
  });
  it('unknown and undated versions fail explicitly', () => {
    expect(dateOf('in 9.9', vctx)).toBe('FAIL:unknown_version');
    expect(dateOf('release 3.4', vctx)).toBe('FAIL:version_has_no_date');
  });
  it('next release → earliest unreleased dated version', () => {
    const r = resolveTemporal('in the next release', vctx);
    expect(r.ok && [r.versionName, r.date]).toEqual(['3.2', '2026-12-15']);
  });
  it('next release with no upcoming versions fails', () => {
    expect(dateOf('in the next release', ctx())).toBe('FAIL:no_upcoming_version');
  });
  it('does not read durations or percentages as versions', () => {
    expect(findTemporalExpressions('it took 1.5 hours').length).toBe(0);
    expect(findTemporalExpressions('latency improved by 2.5%').length).toBe(0);
  });
});

describe('vague and absent', () => {
  it.each(['soon', 'shortly', 'ASAP', 'next sprint', 'in the coming weeks', 'in a few days'])('%s is vague', (raw) => {
    expect(dateOf(raw)).toBe('FAIL:vague');
  });
  it('no expression', () => expect(dateOf('thanks for the logs')).toBe('FAIL:no_expression'));
  it('a specific expression beats a vague one in the same quote', () => {
    expect(dateOf("we'll get to it soon, by Friday at the latest")).toBe('2026-11-27');
  });
});

describe('timezone-aware "today"', () => {
  it('the same instant is a different civil day in different zones', () => {
    const instant = '2026-11-27T23:30:00Z'; // Fri 23:30 UTC
    expect(civilInZone(instant, 'UTC')).toBe('2026-11-27');
    expect(civilInZone(instant, 'Africa/Lagos')).toBe('2026-11-28'); // Sat 00:30
    expect(civilInZone(instant, 'America/Los_Angeles')).toBe('2026-11-27');
  });
  it('"by Friday" said late Friday UTC from Lagos means NEXT Friday', () => {
    const today = civilInZone('2026-11-27T23:30:00Z', 'Africa/Lagos');
    expect(dateOf('by Friday', ctx(today))).toBe('2026-12-04');
  });
  it('DST transitions do not shift civil arithmetic', () => {
    expect(dateOf('in 7 days', ctx('2027-03-10'))).toBe('2027-03-17'); // US DST starts 2027-03-14
  });
});
