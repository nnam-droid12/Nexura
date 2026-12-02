/**
 * The 8D record on a quality escape, and the closing gate used by the Jira workflow validator.
 * The gate rules live in @nexura/core (closureGate); this file stores the record and answers
 * "may this complaint be closed?" for a transition.
 */
import api, { route } from '@forge/api';
import { closureGate, parseSortCsv, sortSummary, type EightD, type GateResult } from '@nexura/core';
import { addActivity } from '../db/ledger';
import { getEscapeByIssue, saveEscape } from '../db/quality';
import { notifyChanged } from './notify';
import { ensureSchema } from './schema-guard';

const clean = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

export async function save8D(issueKey: string, patch: Partial<EightD> & { sortsCsv?: string }, by: string): Promise<{ eightD: EightD; gate: GateResult }> {
  await ensureSchema();
  const rec = await getEscapeByIssue(issueKey);
  if (!rec) throw new Error('This request is not a tracked quality escape.');
  const cur = rec.eightD ?? {};
  const now = new Date().toISOString();
  const next: EightD = {
    ...cur,
    ...(patch.d1Team ? { d1Team: patch.d1Team.map((x) => String(x).trim()).filter(Boolean).slice(0, 20) } : {}),
    ...(patch.d2Problem !== undefined ? { d2Problem: clean(patch.d2Problem) } : {}),
    ...(patch.d4RootCause ? { d4RootCause: { occurrence: clean(patch.d4RootCause.occurrence), escape: clean(patch.d4RootCause.escape), verified: !!patch.d4RootCause.verified } } : {}),
    ...(patch.d5Actions !== undefined ? { d5Actions: clean(patch.d5Actions) } : {}),
    ...(patch.d6Implemented ? { d6Implemented: { at: patch.d6Implemented.at ? String(patch.d6Implemented.at).slice(0, 32) : cur.d6Implemented?.at, evidence: clean(patch.d6Implemented.evidence), verifiedEffective: !!patch.d6Implemented.verifiedEffective, verifiedBy: patch.d6Implemented.verifiedEffective ? by : undefined } } : {}),
    ...(patch.d7Prevent ? { d7Prevent: { pfmeaUpdated: !!patch.d7Prevent.pfmeaUpdated, controlPlanUpdated: !!patch.d7Prevent.controlPlanUpdated, lessonsLearned: clean(patch.d7Prevent.lessonsLearned) } } : {}),
  };
  if (patch.sortsCsv?.trim()) {
    const added = parseSortCsv(patch.sortsCsv, now);
    if (!added.length) throw new Error('No sort results found. Use one line per location: location, inspected, rejected[, lots].');
    rec.sorts = [...(rec.sorts ?? []), ...added];
  }
  // D3 is verified once containment is confirmed and sort results exist.
  if (rec.escape.containedAt && rec.sorts.length) next.d3Containment = { ...(next.d3Containment ?? {}), verifiedAt: next.d3Containment?.verifiedAt ?? rec.escape.containedAt, sorts: rec.sorts };
  else next.d3Containment = { ...(next.d3Containment ?? {}), sorts: rec.sorts };
  rec.eightD = next;
  await saveEscape(rec, null);
  const gate = closeGate(rec.escape.containedAt, next);
  await addActivity({ at: now, kind: '8d', promise_id: null, issue_key: issueKey, actor: by, summary: `${issueKey}: 8D updated${gate.ok ? '; ready to close' : `; ${gate.missing.length} item(s) before it may close`}.` });
  await notifyChanged([issueKey], '8d');
  return { eightD: next, gate };
}

/** Everything that must be true before a quality escape may close. */
export function closeGate(containedAt: string | undefined, e: EightD): GateResult {
  const g = closureGate(e);
  const missing = [...(containedAt ? [] : ['D3: containment confirmed to the customer']), ...g.missing.filter((m) => !(m.startsWith('D3') && containedAt && (e.d3Containment?.sorts?.length ?? 0) > 0))];
  return { ok: missing.length === 0, missing };
}

export async function gateFor(issueKey: string) {
  const rec = await getEscapeByIssue(issueKey);
  if (!rec) return null;
  const s = sortSummary(rec.sorts ?? []);
  return { gate: closeGate(rec.escape.containedAt, rec.eightD ?? {}), eightD: rec.eightD ?? {}, sorts: rec.sorts ?? [], sortSummary: s, containedAt: rec.escape.containedAt ?? null };
}

/**
 * Jira workflow validator (Forge lambda): blocks moving a tracked quality escape into a
 * "done" status until containment is confirmed and the 8D is complete.
 */
export async function validate8DTransition(args: { issue?: { key?: string }; transition?: { to?: { id?: string } } }): Promise<{ result: boolean; errorMessage?: string }> {
  const key = args.issue?.key;
  const toId = args.transition?.to?.id;
  if (!key || !toId) return { result: true };
  await ensureSchema();
  const rec = await getEscapeByIssue(key);
  if (!rec || !rec.text) return { result: true }; // not a quality escape: never interfere
  const st = await api.asApp().requestJira(route`/rest/api/3/status/${toId}`, { headers: { Accept: 'application/json' } });
  const category = st.status === 200 ? ((await st.json()) as { statusCategory?: { key?: string } }).statusCategory?.key : undefined;
  if (category !== 'done') return { result: true };
  const g = closeGate(rec.escape.containedAt, rec.eightD ?? {});
  if (g.ok) return { result: true };
  return { result: false, errorMessage: `Nexura 8D gate: ${key} cannot close yet. Missing: ${g.missing.join('; ')}. Complete the 8D in the Nexura panel.` };
}
