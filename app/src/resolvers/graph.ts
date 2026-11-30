/**
 * "Why did this break?": the dependency chain behind one promise, plus every other promise
 * that rides on the same plan (the ripple). Read as the viewing user, so it never shows
 * work the user cannot see.
 */
import api, { route } from '@forge/api';
import { findImpacted, getPromise } from '../db/ledger';
import type { LedgerPromise } from '../db/mapping';
import { STATE_LABEL } from './view';
import { workItemContext } from '../adapters/twg';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface GraphNode {
  id: string;
  kind: 'customer' | 'promise' | 'ticket' | 'work' | 'epic' | 'version' | 'goal' | 'change' | 'sibling';
  title: string;
  subtitle?: string;
  state?: string;
  url?: string;
  /** Marks the node where the plan changed. */
  changed?: boolean;
}
export interface GraphEdge { from: string; to: string; label?: string; broken?: boolean }
export interface GraphData { promiseId: string; state: string; stateLabel: string; reason: string; nodes: GraphNode[]; edges: GraphEdge[]; ripple: number; source: string }

async function issue(key: string): Promise<Json | null> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary,status,duedate,fixVersions,parent,issuetype`);
  // (id is always returned at the top level; the Teamwork Graph needs it for the work item ARI)
  return res.status === 200 ? ((await res.json()) as Json) : null;
}
async function version(id: string): Promise<Json | null> {
  const res = await api.asUser().requestJira(route`/rest/api/3/version/${id}`);
  return res.status === 200 ? ((await res.json()) as Json) : null;
}

const fmt = (d?: string | null) => (d ? d.slice(0, 10) : null);

export async function buildGraph(promiseId: string, siteUrl: string | null, cloudId?: string): Promise<GraphData> {
  const p = await getPromise(promiseId);
  if (!p) throw new Error('Promise not found.');
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const broken = p.state === 'broken' || p.state === 'at_risk';
  const browse = (k: string) => (siteUrl ? `${siteUrl}/browse/${k}` : undefined);
  const latest = [...p.evidence].reverse().find((e) => e.type !== 'customer_updated');
  const changedRef = broken ? latest?.ref : undefined;

  const add = (n: GraphNode) => { if (!nodes.some((x) => x.id === n.id)) nodes.push(n); return n.id; };
  const customer = add({ id: 'customer', kind: 'customer', title: p.customer.orgName ?? 'Customer', subtitle: 'was told' });
  const promise = add({
    id: 'promise', kind: 'promise', title: `“${p.quote}”`, state: p.state,
    subtitle: `${STATE_LABEL[p.state] ?? p.state} · promised ${p.promisedBy.versionName ? `${p.promisedBy.versionName} · ` : ''}${p.promisedBy.date ?? p.promisedBy.raw}`,
  });
  edges.push({ from: customer, to: promise, label: 'promise' });

  const src = await issue(p.sourceIssueKey);
  const ticket = add({ id: p.sourceIssueKey, kind: 'ticket', title: p.sourceIssueKey, subtitle: src?.fields?.summary ?? 'support ticket', ...(browse(p.sourceIssueKey) ? { url: browse(p.sourceIssueKey)! } : {}) });
  edges.push({ from: promise, to: ticket, label: 'made on' });

  let tail = ticket;
  let workJson: Json | null = null;
  if (p.target.workItemKey && p.target.workItemKey !== p.sourceIssueKey) {
    workJson = await issue(p.target.workItemKey);
    const f = workJson?.fields ?? {};
    const w = add({
      id: p.target.workItemKey, kind: 'work', title: p.target.workItemKey, subtitle: `${f.summary ?? ''}${f.status?.name ? ` · ${f.status.name}` : ''}${f.duedate ? ` · due ${fmt(f.duedate)}` : ''}`,
      changed: changedRef === p.target.workItemKey, ...(browse(p.target.workItemKey) ? { url: browse(p.target.workItemKey)! } : {}),
    });
    edges.push({ from: tail, to: w, label: p.targetResolution === 'explicit_link' ? 'mentions' : 'linked work', broken: broken && changedRef === w });
    tail = w;
  } else if (p.target.workItemKey) {
    workJson = src;
  }

  const epicKey = p.target.epicKey ?? workJson?.fields?.parent?.key;
  if (epicKey) {
    const e = await issue(epicKey);
    const f = e?.fields ?? {};
    const epic = add({
      id: epicKey, kind: 'epic', title: epicKey, subtitle: `${f.summary ?? 'epic'}${f.duedate ? ` · due ${fmt(f.duedate)}` : ''}`,
      changed: changedRef === epicKey, ...(browse(epicKey) ? { url: browse(epicKey)! } : {}),
    });
    edges.push({ from: tail, to: epic, label: 'part of', broken: broken && changedRef === epicKey });
  }

  const versionIds = new Set<string>();
  if (p.promisedBy.versionId) versionIds.add(p.promisedBy.versionId);
  for (const v of workJson?.fields?.fixVersions ?? []) versionIds.add(String(v.id));
  for (const id of [...versionIds].slice(0, 3)) {
    const v = await version(id);
    if (!v) continue;
    const vid = add({
      id: `version:${id}`, kind: 'version', title: `Version ${v.name}`,
      subtitle: `${v.released ? 'released' : 'release'} ${fmt(v.releaseDate) ?? 'unscheduled'}${id === p.promisedBy.versionId ? ' · promised' : ''}`,
      changed: changedRef === `version:${id}`,
    });
    edges.push({ from: tail, to: vid, label: 'ships in', broken: broken && changedRef === `version:${id}` });
  }

  // Company goals the work (or its epic) contributes to, read from the Teamwork Graph.
  let source = 'jira-rest';
  const twgIssueId = workJson?.id ?? src?.id;
  if (!cloudId || !twgIssueId) console.log(`[nexura] TWG skipped: cloudId=${cloudId ? 'yes' : 'no'} issueId=${twgIssueId ?? 'none'}`);
  const twg = cloudId && twgIssueId ? await workItemContext(cloudId, String(twgIssueId)) : null;
  if (twg) {
    source = 'teamwork-graph';
    const anchorFor = (via: 'work' | 'epic') => (via === 'epic' && epicKey ? epicKey : tail);
    for (const goal of twg.goals.slice(0, 3)) {
      const gid = add({ id: `goal:${goal.id}`, kind: 'goal', title: goal.name, subtitle: `company goal${goal.due ? ` · due ${String(goal.due).slice(0, 10)}` : ''}`, ...(goal.url ? { url: goal.url } : {}) });
      edges.push({ from: anchorFor(goal.via), to: gid, label: 'contributes to', broken: broken && changedRef === anchorFor(goal.via) });
    }
  }

  if (broken && latest) {
    const target = nodes.find((n) => n.id === latest.ref) ?? nodes.find((n) => n.changed) ?? nodes.find((n) => n.id === tail)!;
    const change = add({
      id: 'change', kind: 'change', title: latest.type.replace(/_/g, ' '),
      subtitle: `${latest.before ?? '—'} → ${latest.after ?? '—'} · ${new Date(latest.at).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      changed: true,
    });
    edges.push({ from: change, to: target.id, label: 'changed', broken: true });
  }

  // The ripple: other open/at-risk/broken promises that ride on the same work, epic or version.
  const siblings: LedgerPromise[] = (await findImpacted({
    workItemKeys: p.target.workItemKey ? [p.target.workItemKey] : [],
    epicKeys: epicKey ? [epicKey] : [],
    versionIds: [...versionIds],
  })).filter((s) => s.id !== p.id).slice(0, 8);
  const anchor = epicKey ?? (p.target.workItemKey && nodes.some((n) => n.id === p.target.workItemKey) ? p.target.workItemKey : tail);
  for (const s of siblings) {
    const id = add({ id: `sib:${s.id}`, kind: 'sibling', title: s.customer.orgName ?? s.sourceIssueKey, subtitle: `${STATE_LABEL[s.state] ?? s.state} · ${s.sourceIssueKey} · “${s.quote.slice(0, 60)}${s.quote.length > 60 ? '…' : ''}”`, state: s.state, ...(browse(s.sourceIssueKey) ? { url: browse(s.sourceIssueKey)! } : {}) });
    edges.push({ from: anchor, to: id, label: 'also promised', broken: s.state === 'broken' });
  }

  return {
    promiseId: p.id, state: p.state, stateLabel: STATE_LABEL[p.state] ?? p.state, reason: p.stateReason.text,
    nodes, edges, ripple: siblings.filter((s) => s.state === 'broken').length + (p.state === 'broken' ? 1 : 0), source,
  };
}
