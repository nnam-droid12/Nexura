/**
 * The demo seed data, run through the real pipeline (rules extractor, no AI).
 * Guards the demo: if a seeded reply stops behaving as the scenario says, CI fails.
 */
import { describe, expect, it } from 'vitest';
import { RulesExtractor } from '../src/extractor.js';
import { processComment } from '../src/pipeline.js';
import type { VersionInfo } from '../src/types.js';

interface Req { ref: string; reply: string; public?: boolean; links: string[]; promise: string }
const scenarioPath = '../../../scripts/seed/scenario.mjs';
const { REQUESTS, VERSIONS } = (await import(scenarioPath)) as { REQUESTS: Req[]; VERSIONS: { name: string; releaseDate: string }[] };

const versions: VersionInfo[] = VERSIONS.map((v, i) => ({ id: String(32 + i), name: v.name, projectKey: 'PLAT', releaseDate: v.releaseDate, released: false }));
const run = (r: Req) =>
  processComment(
    {
      body: r.reply,
      author: { accountId: 'agent-1', isInternal: true },
      reporterAccountId: 'customer',
      isPublic: r.public !== false,
      madeAt: '2026-11-30T15:00:00Z', // a Monday
      timeZone: 'America/New_York',
      issue: { key: `ENGS-${r.ref}`, projectKey: 'ENGS', linkedKeys: r.links.map((l) => `PLAT-${l}`), linkedParents: {} },
      versions,
    },
    new RulesExtractor(),
  );

describe('seeded scenario behaves as documented', () => {
  it.each(REQUESTS.filter((r) => r.promise.startsWith('none')).map((r) => [r.ref, r] as const))('%s produces no promise', async (_ref, r) => {
    const out = await run(r);
    expect(out.promises).toEqual([]);
  });

  it.each(REQUESTS.filter((r) => r.promise.includes('hero')).map((r) => [r.ref, r] as const))('hero %s resolves to 31 March 2027', async (_ref, r) => {
    const out = await run(r);
    expect(out.promises.map((p) => p.promisedBy?.date)).toContain('2027-03-31');
  });

  it('every promise-bearing reply passes the pre-filter', async () => {
    for (const r of REQUESTS.filter((x) => !x.promise.startsWith('none'))) {
      const out = await run(r);
      expect(out.prefilter.pass, `${r.ref}: ${r.reply}`).toBe(true);
    }
  });

  it('specific deadlines are parsed by code', async () => {
    const byRef = Object.fromEntries(await Promise.all(REQUESTS.map(async (r) => [r.ref, await run(r)] as const)));
    expect(byRef['R-4']!.promises[0]!.promisedBy).toMatchObject({ versionName: '3.2', date: '2026-12-15' });
    expect(byRef['R-5']!.promises.map((p) => p.promisedBy?.date).sort()).toEqual(['2026-12-04', '2027-01-26']); // by Friday + 3.3
    expect(byRef['R-6']!.promises[0]!.promisedBy?.versionName).toBe('3.4');
    expect(byRef['R-7']!.promises[0]!.promisedBy?.date).toBe('2026-12-18');
    expect(byRef['R-8']!.promises[0]!.promisedBy?.date).toBe('2027-06-30');
    expect(byRef['R-9']!.promises[0]!.promiseKind).toBe('conditional');
    expect(byRef['R-10']!.promises[0]!.promisedBy?.date).toBe('2026-12-02'); // 2 business days after Monday
    expect(byRef['R-11']!.promises[0]!.reasons).toContain('hedged');
  });
});
