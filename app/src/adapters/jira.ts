/**
 * JiraRestGraph: the GraphPort implementation used in triggers and consumers (as the app).
 * The Teamwork Graph is user-only (see SPIKES.md §1), so background work reads Jira REST.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { AdfNode, IssueContext, VersionInfo, WorkItemSnapshot } from '@nexura/core';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function get(r: ReturnType<typeof route>): Promise<{ status: number; body: Json | null }> {
  const res = await api.asApp().requestJira(r, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  let body: Json | null = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  return { status: res.status, body };
}

// ---------------- field discovery (cached) ----------------

interface FieldIds { organizations?: string; flagged?: string }
const FIELD_KEY = 'nexura:field-ids:v1';

export async function fieldIds(): Promise<FieldIds> {
  const cached = (await kvs.get(FIELD_KEY)) as FieldIds | undefined;
  if (cached) return cached;
  const { body } = await get(route`/rest/api/3/field`);
  const fields = Array.isArray(body) ? (body as Json[]) : [];
  const ids: FieldIds = {};
  const org = fields.find((f) => f.schema?.custom === 'com.atlassian.servicedesk:sd-customer-organizations');
  if (org) ids.organizations = org.id;
  const flagged = fields.find((f) => f.name === 'Flagged' || f.schema?.custom?.endsWith(':flagged'));
  if (flagged) ids.flagged = flagged.id;
  await kvs.set(FIELD_KEY, ids);
  return ids;
}

// ---------------- issues ----------------

const statusCategory = (f: Json): WorkItemSnapshot['statusCategory'] => {
  const k = f?.status?.statusCategory?.key;
  return k === 'done' ? 'done' : k === 'indeterminate' ? 'indeterminate' : 'new';
};

const toVersion = (v: Json, projectKey?: string): VersionInfo => ({
  id: String(v.id),
  name: String(v.name),
  ...(projectKey ? { projectKey } : {}),
  releaseDate: v.releaseDate ?? null,
  released: !!v.released,
  archived: !!v.archived,
});

export async function workItemSnapshot(key: string): Promise<WorkItemSnapshot | null> {
  const ids = await fieldIds();
  const fields = ['status', 'resolution', 'resolutiondate', 'duedate', 'fixVersions', 'parent', 'project', ...(ids.flagged ? [ids.flagged] : [])].join(',');
  const { status, body } = await get(route`/rest/api/3/issue/${key}?fields=${fields}`);
  if (status !== 200 || !body) return null;
  const f = body.fields ?? {};
  const projectKey = f.project?.key;
  return {
    key: body.key,
    statusCategory: statusCategory(f),
    resolution: f.resolution?.name ?? null,
    resolutionDate: f.resolutiondate ?? null,
    dueDate: f.duedate ?? null,
    fixVersions: (f.fixVersions ?? []).map((v: Json) => toVersion(v, projectKey)),
    parentKey: f.parent?.key ?? null,
    flagged: ids.flagged ? Array.isArray(f[ids.flagged]) && f[ids.flagged].length > 0 : false,
  };
}

export async function version(id: string): Promise<VersionInfo | null> {
  const { status, body } = await get(route`/rest/api/3/version/${id}`);
  if (status !== 200 || !body) return null;
  return toVersion(body);
}

export async function projectVersions(projectKey: string): Promise<VersionInfo[]> {
  const { status, body } = await get(route`/rest/api/3/project/${projectKey}/versions`);
  if (status !== 200 || !Array.isArray(body)) return [];
  return (body as Json[]).map((v) => toVersion(v, projectKey));
}

/** Issue keys currently in a version (bounded): a version slip can affect date promises on them. */
export async function issuesInVersion(versionId: string, max = 100): Promise<string[]> {
  const jql = `fixVersion = ${Number(versionId)}`;
  const { status, body } = await get(route`/rest/api/3/search/jql?jql=${jql}&fields=key&maxResults=${max}`);
  if (status !== 200 || !body) return [];
  return (body.issues ?? []).map((i: Json) => String(i.key));
}

export async function issueExists(key: string): Promise<boolean> {
  const { status } = await get(route`/rest/api/3/issue/${key}?fields=key`);
  return status === 200;
}

export interface SourceContext {
  issue: IssueContext;
  issueKey: string;
  projectKey: string;
  projectType: string;
  isServiceDesk: boolean;
  reporterAccountId: string | null;
  customer: { orgId?: string; orgName?: string };
  summary: string;
}

export async function sourceContext(key: string): Promise<SourceContext | null> {
  const ids = await fieldIds();
  const fields = ['summary', 'project', 'parent', 'issuelinks', 'reporter', ...(ids.organizations ? [ids.organizations] : [])].join(',');
  const { status, body } = await get(route`/rest/api/3/issue/${key}?fields=${fields}`);
  if (status !== 200 || !body) return null;
  const f = body.fields ?? {};
  const projectKey = String(f.project?.key ?? key.split('-')[0]);
  const projectType = String(f.project?.projectTypeKey ?? 'software');
  const linkedKeys: string[] = [];
  for (const l of f.issuelinks ?? []) {
    const k = l.outwardIssue?.key ?? l.inwardIssue?.key;
    if (k) linkedKeys.push(k);
  }
  const linkedParents: Record<string, string | null> = {};
  for (const k of linkedKeys.slice(0, 10)) {
    const snap = await workItemSnapshot(k);
    linkedParents[k] = snap?.parentKey ?? null;
  }
  const reporterAccountId = f.reporter?.accountId ?? null;
  let customer: SourceContext['customer'] = {};
  const orgs = ids.organizations ? f[ids.organizations] : null;
  if (Array.isArray(orgs) && orgs[0]) customer = { orgId: String(orgs[0].id), orgName: String(orgs[0].name) };
  else if (reporterAccountId) customer = await reporterOrganization(reporterAccountId);
  return {
    issue: { key: body.key, projectKey, parentKey: f.parent?.key ?? null, linkedKeys, linkedParents },
    issueKey: body.key,
    projectKey,
    projectType,
    isServiceDesk: projectType === 'service_desk' || projectType === 'customer_service',
    reporterAccountId,
    customer,
    summary: String(f.summary ?? ''),
  };
}

async function reporterOrganization(accountId: string): Promise<{ orgId?: string; orgName?: string }> {
  const res = await api.asApp().requestJira(route`/rest/servicedeskapi/organization?accountId=${accountId}&limit=1`, {
    headers: { Accept: 'application/json', 'X-ExperimentalApi': 'opt-in' },
  });
  if (res.status !== 200) return {};
  const body = (await res.json().catch(() => null)) as Json | null;
  const org = body?.values?.[0];
  return org ? { orgId: String(org.id), orgName: String(org.name) } : {};
}

// ---------------- comments & users ----------------

export interface CommentInfo {
  id: string;
  body: AdfNode | string;
  authorAccountId: string;
  authorAccountType: string | null;
  created: string;
  updated: string;
  jsdPublic: boolean | null;
}

export async function comment(issueKey: string, commentId: string): Promise<CommentInfo | null> {
  const { status, body } = await get(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`);
  if (status !== 200 || !body) return null;
  return {
    id: String(body.id),
    body: body.body ?? '',
    authorAccountId: String(body.author?.accountId ?? ''),
    authorAccountType: body.author?.accountType ?? null,
    created: body.created,
    updated: body.updated ?? body.created,
    jsdPublic: typeof body.jsdPublic === 'boolean' ? body.jsdPublic : null,
  };
}

export async function accountType(accountId: string): Promise<string | null> {
  const { status, body } = await get(route`/rest/api/3/user?accountId=${accountId}`);
  return status === 200 ? (body?.accountType ?? null) : null;
}

export async function siteUrl(): Promise<string | null> {
  const { body } = await get(route`/rest/api/3/serverInfo`);
  return body?.baseUrl ?? null;
}
