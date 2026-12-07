import { describe, expect, it } from 'vitest';
import { analyzeEscape, DEMO_COMPLAINT, demoWorld, eightDReportHtml, eightDTitle } from '../src/index.js';

const NOW = '2026-12-02T09:00:00Z';
const W = demoWorld(NOW);
const A = analyzeEscape({ id: 'E', text: DEMO_COMPLAINT.body, reportedAt: W.complaintAt, now: NOW, world: W, issueKey: 'KCQ-1' });

describe('8D report page', () => {
  it('title names customer, part and defect', () => {
    expect(eightDTitle({ analysis: A, world: W, complaintKey: 'KCQ-1' })).toBe('8D KCQ-1: Halden Motor Works 7741-B crack / fracture');
  });
  it('lists suspect lots, open disciplines, line stop and cost; escapes HTML', () => {
    const html = eightDReportHtml({ analysis: A, world: W, eightD: { d2Problem: 'Cracks <at> bend' }, sorts: [], complaintKey: 'KCQ-1', site: 'https://x.atlassian.net', tasks: [{ key: 'CB-1', title: 'Sort', done: true }], now: NOW });
    expect(html).toMatch(/L2611/);
    expect(html).toMatch(/Cracks &lt;at&gt; bend/);
    expect(html).toMatch(/D4: occurrence root cause/);
    expect(html).toMatch(/Line-stop countdown/);
    expect(html).toMatch(/Cost of poor quality/);
    expect(html).toMatch(/browse\/CB-1/);
  });
});
