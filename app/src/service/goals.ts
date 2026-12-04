/**
 * Company goals a complaint puts at risk, read from the Teamwork Graph as the viewing user:
 * the goals the complaint contributes to, the other work items on the same goals, and the people
 * assigned to the complaint's linked tasks. Nexura's own register adds what each related complaint is.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { goalPeers, taskPeople, workItemContext } from '../adapters/twg';
import { getEscapeByIssue } from '../db/quality';

export interface RelatedItem { key: string; summary?: string; url?: string; status?: string; done?: boolean; isEscape: boolean }
export interface GoalAtRisk { id: string; name: string; url?: string; due?: string | null; related: RelatedItem[] }
export interface GoalContext {
  issueKey: string;
  goals: GoalAtRisk[];
  people: { accountId: string; name: string }[];
  tasks: { key: string; summary?: string; url?: string }[];
  fromTeamworkGraph: boolean;
}

const CLOUD_KEY = 'nexura:cloud-id';

/** Resolvers see the cloud id; Rovo actions may not, so it is remembered. */
export async function rememberCloudId(cloudId?: string): Promise<void> {
  if (cloudId && (await kvs.get(CLOUD_KEY)) !== cloudId) await kvs.set(CLOUD_KEY, cloudId);
}
export async function knownCloudId(given?: string): Promise<string | undefined> {
  return given ?? ((await kvs.get(CLOUD_KEY)) as string | undefined);
}

async function issueId(issueKey: string): Promise<string | undefined> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=key`, { headers: { Accept: 'application/json' } });
  return res.status === 200 ? ((await res.json()) as { id?: string }).id : undefined;
}

/** Live status of work items the user can see; items the user cannot see are left out. */
async function visible(keys: string[]): Promise<Map<string, { summary?: string; status: string; done: boolean }>> {
  const out = new Map<string, { summary?: string; status: string; done: boolean }>();
  const real = [...new Set(keys.filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k)))];
  if (!real.length) return out;
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql: `key in (${real.slice(0, 100).join(',')})`, fields: ['summary', 'status'], maxResults: 100 }),
  });
  if (res.status !== 200) return out;
  const j = (await res.json()) as { issues?: { key: string; fields: { summary?: string; status?: { name?: string; statusCategory?: { key?: string } } } }[] };
  for (const i of j.issues ?? []) out.set(i.key, { summary: i.fields.summary, status: i.fields.status?.name ?? 'unknown', done: i.fields.status?.statusCategory?.key === 'done' });
  return out;
}

async function displayName(accountId: string): Promise<string> {
  const res = await api.asUser().requestJira(route`/rest/api/3/user?accountId=${accountId}`, { headers: { Accept: 'application/json' } });
  return res.status === 200 ? (((await res.json()) as { displayName?: string }).displayName ?? 'Unknown person') : 'Unknown person';
}

export async function goalContext(issueKey: string, cloudIdGiven?: string): Promise<GoalContext> {
  const empty: GoalContext = { issueKey, goals: [], people: [], tasks: [], fromTeamworkGraph: false };
  const cloudId = await knownCloudId(cloudIdGiven);
  const id = await issueId(issueKey);
  if (!cloudId || !id) return empty;

  const [peers, tp, base] = await Promise.all([goalPeers(cloudId, id), taskPeople(cloudId, id), workItemContext(cloudId, id)]);
  // Goals from the older query still count when the new one has not answered.
  const goalsRaw = peers ?? (base?.goals ?? []).map((goal) => ({ goal, others: [] }));
  const relatedKeys = goalsRaw.flatMap((g) => g.others.map((o) => o.key)).filter((k) => k !== issueKey);
  const taskKeys = (tp?.tasks ?? []).map((t) => t.key);
  const seen = await visible([...relatedKeys, ...taskKeys]);

  const goals: GoalAtRisk[] = [];
  for (const g of goalsRaw) {
    const related: RelatedItem[] = [];
    for (const o of g.others) {
      const v = seen.get(o.key);
      if (!v || o.key === issueKey || related.some((r) => r.key === o.key)) continue;
      related.push({ key: o.key, summary: v.summary ?? o.summary, url: o.url, status: v.status, done: v.done, isEscape: !!(await getEscapeByIssue(o.key)) });
    }
    goals.push({ id: g.goal.id, name: g.goal.name, url: g.goal.url, due: g.goal.due ?? null, related });
  }
  const people = await Promise.all((tp?.people ?? []).slice(0, 10).map(async (p) => ({ accountId: p.accountId, name: await displayName(p.accountId) })));
  return {
    issueKey,
    goals,
    people,
    tasks: (tp?.tasks ?? []).filter((t) => seen.has(t.key)).map((t) => ({ key: t.key, summary: seen.get(t.key)?.summary ?? t.summary, url: t.url })),
    fromTeamworkGraph: !!(peers || tp || base),
  };
}
