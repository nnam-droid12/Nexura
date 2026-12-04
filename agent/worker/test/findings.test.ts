import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findingsMarkdown, findingsNote, isApproval, isRefusal, toFindings } from '../src/findings.ts';

const issue = { key: 'KCQ-21', summary: 'Cracked brackets HM-55102-A', description: 'The label on the boxes shows lot L2611. Cracks at the bend radius.' };
const raw = {
  photos: [
    { index: 1, shows: 'label', defect: 'none', where: '', size: 'not measurable from photo', count: null, partNo: '7741-B', lotNo: 'L2612', qty: 600, supplier: null, observation: 'Box label.', confidence: 'high' },
    { index: 2, shows: 'part', defect: 'crack', where: 'bend radius', size: 'not measurable from photo', count: 2, partNo: null, lotNo: null, qty: null, supplier: null, observation: 'Two cracked brackets.', confidence: 'medium' },
  ],
  defect: 'crack', summary: 'Cracked brackets.', matchesComplaint: 'yes', matchReason: 'Same defect.',
};

test('label lot that differs from the email is flagged', () => {
  const f = toFindings(raw, issue, ['label.png', 'part.jpg'], 'm');
  assert.ok(f.checks.some((c) => c.includes('lot L2612') && c.includes('L2611')));
  assert.ok(f.checks.some((c) => c.includes('part 7741-B')));
  assert.equal(f.photos[1]!.defect, 'crack');
});

test('unknown values from the model fall back safely', () => {
  const f = toFindings({ photos: [{ shows: 'x', defect: 'explosion', confidence: 'sure' }], defect: 'boom', matchesComplaint: 'maybe' }, issue, ['a.jpg'], 'm');
  assert.equal(f.photos[0]!.defect, 'unclear');
  assert.equal(f.photos[0]!.shows, 'other');
  assert.equal(f.photos[0]!.confidence, 'low');
  assert.equal(f.matchesComplaint, 'unclear');
  assert.ok(f.checks.some((c) => c.includes('close-up')));
});

test('never returns more photos than were sent', () => {
  const f = toFindings({ photos: [raw.photos[0], raw.photos[1], raw.photos[1]] }, issue, ['only.jpg'], 'm');
  assert.equal(f.photos.length, 1);
});

test('markdown and note carry the facts', () => {
  const f = toFindings(raw, issue, ['label.png', 'part.jpg'], 'm');
  const md = findingsMarkdown(f);
  assert.match(md, /Photo inspection: KCQ-21/);
  assert.match(md, /lot L2612/);
  const note = findingsNote(f, 'Sam');
  assert.match(note, /approved by Sam/);
  assert.match(note, /Root cause is not stated/);
});

test('approval words', () => {
  for (const y of ['yes', 'Yes please', 'ok', 'approve', 'post it', 'looks good']) assert.ok(isApproval(y), y);
  for (const n of ['no', 'cancel', "don't post"]) assert.ok(isRefusal(n), n);
  assert.ok(!isApproval('the crack is on the left side'));
});
