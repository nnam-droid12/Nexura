/**
 * Teamwork Graph adapter (as the user; the Teamwork Graph API is user-only).
 * Uses Nexura's persisted Cypher queries (registered by scripts/twg/register-queries.mjs).
 * Returns null when the queries are not registered or the graph has no answer, so callers fall back to Jira REST.
 */
import api from '@forge/api';
import { kvs } from '@forge/kvs';
import queries from '../twg-queries.json';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface TwgGoal { id: string; key?: string; name: string; url?: string; due?: string | null; via: 'work' | 'epic' }
export interface TwgContext { goals: TwgGoal[]; epics: { key: string; summary?: string; due?: string | null }[]; versions: { name: string; releasedAt?: string | null; status?: string }[] }

const DATA = `data { __typename
  ... on JiraWorkItem { key summary dueAt webUrl }
  ... on JiraVersion { name releasedAt status }
  ... on AtlassianGoal { key name url dueDateEndedAt }
}`;

const QUERY = `query nexura_workItemContext($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
    edges { node { columns { key value {
      __typename
      ... on CypherQueryResultNode { id ${DATA} }
      ... on CypherQueryResultListNode { nodes { id ${DATA} } }
    } } } }
  }
}`;

export const twgEnabled = () => typeof (queries as Json).workItemContext === 'string';

function list(value: Json | undefined): Json[] {
  if (!value) return [];
  if (Array.isArray(value.nodes)) return value.nodes.filter(Boolean);
  return value.data ? [value] : [];
}

/**
 * Stable answers: up to 3 attempts, then the last good answer for this work item (60 min). The Preview
 * API intermittently answers "User is not permitted to query this organization" (measured ~80% of calls),
 * so a slow or failed graph call never makes nodes flicker in and out of the "Why?" view.
 */
export async function workItemContext(cloudId: string, issueId: string): Promise<TwgContext | null> {
  if (!twgEnabled() || !cloudId || !issueId) return null;
  const cacheKey = `nexura:twg:wic:${issueId}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const fresh = await queryOnce(cloudId, issueId);
    if (fresh) {
      await kvs.set(cacheKey, { at: Date.now(), value: fresh });
      return fresh;
    }
  }
  const cached = (await kvs.get(cacheKey)) as { at: number; value: TwgContext } | undefined;
  if (cached && Date.now() - cached.at < 60 * 60_000) {
    console.log(`[nexura] TWG workItemContext issue=${issueId}: using last good answer`);
    return cached.value;
  }
  return null;
}

async function queryOnce(cloudId: string, issueId: string): Promise<TwgContext | null> {
  try {
    const res = await api.asUser().requestTeamworkGraph(QUERY, {
      queryKey: (queries as Json).workItemContext,
      queryParams: { workItemAri: `ari:cloud:jira:${cloudId}:issue/${issueId}` },
    });
    const body = (typeof (res as Json)?.json === 'function' ? await (res as Json).json() : res) as Json;
    if (body?.errors?.length) {
      console.warn(`[nexura] TWG query errors: ${JSON.stringify(body.errors).slice(0, 300)}`);
      return null;
    }
    const row = body?.data?.customQuery?.edges?.[0]?.node?.columns as Json[] | undefined;
    if (!row) { console.log('[nexura] TWG workItemContext: no rows'); return null; }
    const col = (k: string) => row.find((c) => c.key === k)?.value as Json | undefined;
    const goal = (n: Json, via: TwgGoal['via']): TwgGoal => ({ id: n.id, key: n.data?.key, name: n.data?.name ?? 'Goal', url: n.data?.url, due: n.data?.dueDateEndedAt ?? null, via });
    const seen = new Set<string>();
    const goals = [...list(col('goals')).map((n) => goal(n, 'work')), ...list(col('epicGoals')).map((n) => goal(n, 'epic'))]
      .filter((g) => g.id && !seen.has(g.id) && seen.add(g.id));
    console.log(`[nexura] TWG workItemContext issue=${issueId}: epics=${list(col('epics')).length} versions=${list(col('versions')).length} goals=${goals.length}`);
    return {
      goals,
      epics: list(col('epics')).map((n) => ({ key: n.data?.key, summary: n.data?.summary, due: n.data?.dueAt ?? null })).filter((e) => e.key),
      versions: list(col('versions')).map((n) => ({ name: n.data?.name, releasedAt: n.data?.releasedAt ?? null, status: n.data?.status })).filter((v) => v.name),
    };
  } catch (e) {
    console.warn(`[nexura] TWG unavailable: ${String(e)}`);
    return null;
  }
}
