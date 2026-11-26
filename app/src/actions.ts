/**
 * Rovo actions (shared by the Nexura agent, the promise-keeper skill and the MCP server).
 * Every action returns data from the ledger or the deterministic engine, with ticket links,
 * and only for tickets the invoking user can see. The agent narrates; it never decides.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { civilInZone, draftCustomerUpdate, formatCivil, simulate, type HypotheticalChange, type VersionInfo } from '@nexura/core';
import * as jira from './adapters/jira';
import { findImpacted, getPromise, listForIssue, listInbox } from './db/ledger';
import type { LedgerPromise } from './db/mapping';
import { STATE_LABEL } from './resolvers/view';
import { ensureSchema } from './service/schema-guard';
import { SnapshotCache, snapshotFor } from './service/snapshot';
import { getSettings } from './settings';
import { noteLinks } from './service/speak';

type Payload = Record<string, unknown> & { context?: { jira?: { issueKey?: string } } };
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
const bool = (v: unknown) => v === true || v === 'true';

async function site(): Promise<string> {
  return ((await kvs.get('nexura:site-url')) as string | undefined) ?? '';
}

/** Keys the invoking user can see (one JQL per 50 keys). */
async function visibleKeys(keys: string[]): Promise<Set<string>> {
  const unique = [...new Set(keys)];
  const ok = new Set<string>();
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const jql = `key in (${chunk.join(',')})`;
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=key&maxResults=50`);
    if (res.status !== 200) continue;
    const body = (await res.json()) as { issues?: { key: string }[] };
    for (const it of body.issues ?? []) ok.add(it.key);
  }
  return ok;
}

async function visible(promises: LedgerPromise[]): Promise<LedgerPromise[]> {
  const ok = await visibleKeys(promises.map((p) => p.sourceIssueKey));
  return promises.filter((p) => ok.has(p.sourceIssueKey));
}

function row(p: LedgerPromise, base: string) {
  return {
    id: p.id,
    state: STATE_LABEL[p.state] ?? p.state,
    customer: p.customer.orgName ?? null,
    quote: p.quote,
    promised: p.promisedBy.versionName ? `version ${p.promisedBy.versionName}${p.promisedBy.date ? ` (${formatCivil(p.promisedBy.date)})` : ''}` : p.promisedBy.date ? formatCivil(p.promisedBy.date) : p.promisedBy.raw,
    madeOn: p.madeAt.slice(0, 10),
    ticket: p.sourceIssueKey,
    ticketUrl: base ? `${base}/browse/${p.sourceIssueKey}` : undefined,
    dependsOn: [p.target.workItemKey, p.target.epicKey].filter(Boolean).join(' → ') || null,
    why: p.stateReason.text,
  };
}

const counts = (ps: LedgerPromise[]) => {
  const c: Record<string, number> = {};
  for (const p of ps) c[STATE_LABEL[p.state] ?? p.state] = (c[STATE_LABEL[p.state] ?? p.state] ?? 0) + 1;
  return c;
};

// ---------------- list-promises ----------------
export async function listPromisesAction(payload: Payload) {
  await ensureSchema();
  const state = str(payload.state);
  const stateMap: Record<string, string> = { broken: 'broken', 'at risk': 'at_risk', at_risk: 'at_risk', open: 'open', 'on track': 'open', possible: 'needs_confirmation', needs_confirmation: 'needs_confirmation', kept: 'kept', resolved: 'resolved' };
  const states = state ? [stateMap[state.toLowerCase()] ?? state.toLowerCase()] : ['broken', 'at_risk', 'needs_confirmation', 'open'];
  const days = num(payload.dueWithinDays);
  const rows = await visible(await listInbox({
    states: states as never,
    ...(str(payload.customer) ? { customer: str(payload.customer)! } : {}),
    ...(days ? { dueBefore: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10) } : {}),
    limit: Math.min(num(payload.limit) ?? 25, 100),
  }));
  const base = await site();
  return {
    summary: rows.length ? `${rows.length} promise(s): ${Object.entries(counts(rows)).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')}.` : 'No promises match.',
    counts: counts(rows),
    promises: rows.map((p) => row(p, base)),
  };
}

// ---------------- customer-promises ----------------
export async function customerPromisesAction(payload: Payload) {
  await ensureSchema();
  const customer = str(payload.customer);
  if (!customer) return { error: 'Which customer? Pass the organization name, e.g. "Acme Health".' };
  const all = await visible(await listInbox({ customer, states: ['broken', 'at_risk', 'needs_confirmation', 'open', 'kept', 'resolved'] as never, limit: 300 }));
  const base = await site();
  return {
    summary: all.length ? `${all.length} promise(s) to ${customer}: ${Object.entries(counts(all)).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')}.` : `Nexura has no recorded promises to ${customer}.`,
    counts: counts(all),
    promises: all.map((p) => ({ ...row(p, base), history: p.history.map((h) => `${h.at.slice(0, 10)}: ${h.from ?? 'new'} → ${h.to} (${h.reason.text})`) })),
  };
}

// ---------------- check-before-reply ----------------
export async function checkBeforeReplyAction(payload: Payload) {
  await ensureSchema();
  const issueKey = str(payload.issueKey) ?? payload.context?.jira?.issueKey;
  if (!issueKey) return { error: 'Which ticket? Pass an issue key such as ENGS-30.' };
  const ok = await visibleKeys([issueKey]);
  if (!ok.has(issueKey)) return { error: `You cannot see ${issueKey}.` };
  const onTicket = await listForIssue(issueKey);
  const customer = onTicket.find((p) => p.customer.orgName)?.customer.orgName ?? (await jira.sourceContext(issueKey))?.customer.orgName;
  const forCustomer = customer ? await visible(await listInbox({ customer, states: ['broken', 'at_risk', 'open', 'needs_confirmation'] as never, limit: 50 })) : [];
  const base = await site();
  const broken = [...onTicket, ...forCustomer].filter((p) => p.state === 'broken' || p.state === 'at_risk');
  const guidance = broken.length
    ? `Before replying: ${broken.length} earlier promise(s) to ${customer ?? 'this customer'} no longer hold. Acknowledge them honestly; do not repeat their old dates.`
    : onTicket.length
      ? 'Earlier promises on this ticket are still on track. Stay consistent with them.'
      : 'No earlier promises on this ticket.';
  return {
    summary: guidance,
    customer: customer ?? null,
    promisesOnThisTicket: onTicket.filter((p) => p.state !== 'dismissed').map((p) => row(p, base)),
    otherOpenPromisesToThisCustomer: forCustomer.filter((p) => p.sourceIssueKey !== issueKey).map((p) => row(p, base)),
  };
}

// ---------------- check-plan-change-impact (what-if) ----------------
export async function checkPlanChangeImpactAction(payload: Payload) {
  await ensureSchema();
  const issueKey = str(payload.issueKey) ?? payload.context?.jira?.issueKey;
  if (!issueKey) return { error: 'Which epic or work item? Pass an issue key such as PLAT-33510.' };
  const ok = await visibleKeys([issueKey]);
  if (!ok.has(issueKey)) return { error: `You cannot see ${issueKey}.` };
  const newDueDate = str(payload.newDueDate);
  if (newDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(newDueDate)) return { error: 'newDueDate must be YYYY-MM-DD.' };
  const cancel = bool(payload.cancel);
  const moveTo = str(payload.moveToVersion);

  const change: HypotheticalChange = { issueKey };
  if (newDueDate) change.dueDate = newDueDate;
  if (cancel) change.resolution = "Won't Do";
  if (moveTo) {
    const project = issueKey.split('-')[0]!;
    const versions: VersionInfo[] = await jira.projectVersions(project);
    const v = versions.find((x) => x.name.toLowerCase() === moveTo.toLowerCase() || x.name.toLowerCase() === `v${moveTo.toLowerCase()}`);
    if (!v) return { error: `No version named "${moveTo}" in ${project}. Known: ${versions.map((x) => x.name).join(', ')}` };
    change.fixVersion = v;
  }
  const affected = await visible(await findImpacted({ workItemKeys: [issueKey], epicKeys: [issueKey], versionIds: [] }));
  const settings = await getSettings();
  const now = new Date().toISOString();
  const cache = new SnapshotCache();
  const inputs = [];
  for (const p of affected) inputs.push({ promise: p, snapshot: await snapshotFor(p, cache) });
  const hypothetical = !!(newDueDate || cancel || moveTo);
  const result = simulate(inputs, change, civilInZone(now, settings.timeZone), now, { atRiskDays: settings.atRiskDays });
  const base = await site();
  const describe = [newDueDate && `due ${formatCivil(newDueDate)}`, moveTo && `version ${moveTo}`, cancel && 'cancelled'].filter(Boolean).join(', ');
  const summary = !affected.length
    ? `No customer promises depend on ${issueKey}.`
    : !hypothetical
      ? `${affected.length} customer promise(s) depend on ${issueKey} right now.`
      : result.wouldBreak.length
        ? `If ${issueKey} is ${describe}, ${result.wouldBreak.length} promise(s) to ${result.customersAffected.length} customer(s) would break: ${result.customersAffected.join(', ')}.`
        : `If ${issueKey} is ${describe}, no customer promise would break${result.wouldBeAtRisk.length ? ` (${result.wouldBeAtRisk.length} would be at risk)` : ''}.`;
  const withUrl = (r: { sourceIssueKey: string }) => ({ ...r, ticketUrl: base ? `${base}/browse/${r.sourceIssueKey}` : undefined });
  return {
    summary,
    simulated: hypothetical ? describe : null,
    note: 'Simulation by Nexura\'s deterministic rules; nothing was changed in Jira.',
    wouldBreak: result.wouldBreak.map(withUrl),
    wouldBeAtRisk: result.wouldBeAtRisk.map(withUrl),
    wouldRecover: result.wouldRecover.map(withUrl),
    unaffected: result.unaffected,
    dependingPromises: hypothetical ? undefined : affected.map((p) => row(p, base)),
  };
}

// ---------------- promise-stats (for charts) ----------------
export async function promiseStatsAction(payload: Payload) {
  await ensureSchema();
  const all = await visible(await listInbox({ states: ['broken', 'at_risk', 'needs_confirmation', 'open', 'kept', 'resolved'] as never, limit: 300 }));
  const by = (key: (p: LedgerPromise) => string | null | undefined) => {
    const m = new Map<string, { total: number; broken: number; atRisk: number; kept: number; customerUpdated: number }>();
    for (const p of all) {
      const k = key(p) ?? 'Unknown';
      const e = m.get(k) ?? { total: 0, broken: 0, atRisk: 0, kept: 0, customerUpdated: 0 };
      e.total++;
      if (p.state === 'broken') e.broken++;
      if (p.state === 'at_risk') e.atRisk++;
      if (p.state === 'kept') e.kept++;
      if (p.state === 'resolved') e.customerUpdated++;
      m.set(k, e);
    }
    return [...m.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.broken - a.broken || b.total - a.total);
  };
  // Time from the plan change that broke a promise to the customer being updated.
  const leadMinutes: number[] = [];
  for (const p of all) {
    const brokeAt = p.history.find((h) => h.to === 'broken')?.at;
    const updatedAt = p.history.find((h) => h.reason.code === 'customer_updated')?.at;
    if (brokeAt && updatedAt) leadMinutes.push((Date.parse(updatedAt) - Date.parse(brokeAt)) / 60000);
  }
  leadMinutes.sort((a, b) => a - b);
  const median = leadMinutes.length ? Math.round(leadMinutes[Math.floor(leadMinutes.length / 2)]!) : null;
  const groupBy = (str(payload.groupBy) ?? 'customer').toLowerCase();
  const groups = groupBy === 'epic' ? by((p) => p.target.epicKey) : groupBy === 'owner' ? by((p) => p.ownerAccountId) : groupBy === 'month' ? by((p) => p.madeAt.slice(0, 7)) : by((p) => p.customer.orgName);
  return {
    summary: `${all.length} promises tracked; ${all.filter((p) => p.state === 'broken').length} broken, ${all.filter((p) => p.state === 'at_risk').length} at risk, ${all.filter((p) => p.state === 'resolved').length} with the customer updated.`,
    totalsByState: counts(all),
    groupedBy: groupBy,
    groups,
    medianMinutesFromBreakToCustomerUpdate: median,
    chartHint: `Bar chart of "broken" and "total" per ${groupBy}.`,
    chartUrl: (await noteLinks()).nexura ? `${(await noteLinks()).nexura}/insights` : undefined,
    chartWhere: 'Nexura page → Insights tab',
  };
}

// ---------------- draft-customer-update ----------------
export async function draftCustomerUpdateAction(payload: Payload) {
  await ensureSchema();
  const id = str(payload.promiseId);
  if (!id) return { error: 'Which promise? Pass promiseId from list-promises or check-before-reply.' };
  const p = await getPromise(id);
  if (!p) return { error: 'Promise not found.' };
  const ok = await visibleKeys([p.sourceIssueKey]);
  if (!ok.has(p.sourceIssueKey)) return { error: `You cannot see ${p.sourceIssueKey}.` };
  const d = draftCustomerUpdate({ promise: p, ...(str(payload.customerName) ? { customerName: str(payload.customerName)! } : {}) });
  return {
    summary: `Draft update for ${p.customer.orgName ?? 'the customer'} on ${p.sourceIssueKey}. Nexura never sends it: a person reviews and sends it from the ticket.`,
    draft: d.body,
    situation: d.situation,
    factsUsed: d.allowedFacts,
    ticketUrl: (await site()) ? `${await site()}/browse/${p.sourceIssueKey}` : undefined,
  };
}
