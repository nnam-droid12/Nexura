import { describe, expect, it } from 'vitest';
import { analyzeEscape, containmentDraft, DEMO_COMPLAINT, demoWorld, draftText, mergeLineSupply, parseLineSupply } from '../src/index.js';

const NOW = '2026-12-02T09:00:00Z'; // Wednesday
const W = demoWorld(NOW);
const H = 3_600_000;
// The demo complaint without the stock sentence: Nexura has to ask.
const NO_STOCK = DEMO_COMPLAINT.body.replace(/We have quarantined the boxes\..*per day\./, 'We have quarantined the boxes.');

describe('customer replies update the line-stop countdown', () => {
  it('without stock figures, a safety complaint asks for them, and the customer reply draft carries the question', () => {
    const a = analyzeEscape({ id: 'E', text: NO_STOCK, reportedAt: W.complaintAt, now: NOW, world: W, issueKey: 'KCQ-9' });
    expect(a.lineStop?.state).toBe('unknown');
    expect(a.questions.some((q) => /good stock/.test(q))).toBe(true);
    const ack = a.actions.find((x) => x.key.startsWith('ack:'))!;
    expect(draftText(containmentDraft(ack, a, W))).toMatch(/please reply with one detail: how much good stock/);
  });

  it('a reply with pieces and usage starts the countdown from the reply', () => {
    const replies = [{ at: NOW, text: 'Hi, we have 300 good brackets left and our line uses 1,200 per day.' }];
    const a = analyzeEscape({ id: 'E', text: NO_STOCK, reportedAt: W.complaintAt, now: NOW, world: W, replies });
    const ls = a.lineStop!;
    expect(ls.runoutAt).toBe(new Date(Date.parse(NOW) + 6 * H).toISOString()); // 300 / 50 per hour
    expect(ls.state).toBe('tight'); // sort crew at +5 h: 1 h to spare
    expect(ls.basis).toMatch(/counted from their reply/);
    expect(a.questions.some((q) => /good stock/.test(q))).toBe(false);
  });

  it('usage from the complaint carries into a reply that only gives pieces', () => {
    const s = mergeLineSupply('Our line uses 1,200 per day.', [{ at: NOW, text: 'About 300 left.' }]);
    expect(s.coverHours).toBe(6);
    expect(s.asOf).toBe(NOW);
  });

  it('the latest reply wins; replies without figures are ignored', () => {
    const s = mergeLineSupply(DEMO_COMPLAINT.body, [
      { at: '2026-12-02T10:00:00Z', text: 'Thanks, the sort crew has arrived.' },
      { at: '2026-12-02T12:00:00Z', text: 'Update: we now have 2 days left after a delivery from your other plant.' },
    ]);
    expect(s.coverHours).toBe(48);
    expect(s.asOf).toBe('2026-12-02T12:00:00Z');
    expect(s.usagePerHour).toBe(50);
  });

  it('does not read time words as pieces left', () => {
    expect(parseLineSupply('We have 3 hours left on this shift.', 50).coverHours).toBe(3);
    expect(parseLineSupply('Please answer, 2 days left on the deadline.', 50).coverHours).toBe(48);
  });
});
