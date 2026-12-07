import { describe, expect, it } from 'vitest';
import { analyzeEscape, containmentDraft, DEMO_COMPLAINT, demoWorld, draftText, unknownNumbers } from '../src/index.js';

const NOW = '2026-12-02T09:00:00Z';
const W = demoWorld(NOW);
const A = analyzeEscape({ id: 'E', text: DEMO_COMPLAINT.body, reportedAt: W.complaintAt, now: NOW, world: W, issueKey: 'KCQ-1' });
const draft = (kind: string, key?: string) => containmentDraft(A.actions.find((x) => x.kind === kind && (!key || x.key.startsWith(key)))!, A, W, { supplier: 'Kelbrook Pressings Ltd', complaintKey: 'KCQ-1' });

describe('containment drafts', () => {
  it('customer reply lists the containment and the line supply', () => {
    const d = draft('acknowledge', 'ack:');
    expect(d.channel).toBe('customer_reply');
    const t = draftText(d);
    expect(t).toMatch(/ASN-30425/);
    expect(t).toMatch(/Supply to your line: sort crew/);
    expect(t).toMatch(/Kelbrook Pressings Ltd/);
  });
  it('safety escalation is internal', () => {
    expect(draft('acknowledge', 'safety').channel).toBe('internal');
  });
  it('sort instruction has the crew deadline and the run-out time', () => {
    const t = draftText(draft('sort_at_customer'));
    expect(t).toMatch(/Crew on site by/);
    expect(t).toMatch(/good stock runs out/);
  });
  it('every kind of action has a draft', () => {
    for (const x of A.actions) expect(containmentDraft(x, A, W).body.length).toBeGreaterThan(0);
  });
  it('rejects invented numbers in an edited draft', () => {
    const t = draftText(draft('intercept'));
    expect(unknownNumbers(t, t)).toEqual([]);
    expect(unknownNumbers(t.replace('2,400', '2,500'), t)).toEqual(['2500']);
  });
});
