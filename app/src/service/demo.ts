/**
 * One-click demo scenario for judges and new installs.
 * Creates (labelled nexura-demo) an epic + 3 work items in a product project and 3 requests from
 * 3 fictional customer organizations in a service project, then posts the agent replies AS THE USER,
 * so Nexura records the promises through the real pipeline. Dates are relative to today.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { addDays, civilInZone, quarterEnd, quarterOf } from '@nexura/core';
import { fieldIds } from '../adapters/jira';
import { deleteBySourceIssues } from '../db/ledger';
import { ensureSchema } from './schema-guard';
import { notifyChanged } from './notify';
import { getSettings } from '../settings';

const LABEL = 'nexura-demo';
const KEY = 'nexura:demo-state';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface DemoState {
  supportProject: string;
  productProject: string;
  epicKey: string;
  workKeys: string[];
  requestKeys: string[];
  orgIds: string[];
  quarterLabel: string;
  dueOnTrack: string;
  dueSlipped: string;
  createdAt: string;
}

async function call(principal: 'app' | 'user', method: string, r: ReturnType<typeof route>, body?: unknown, extraHeaders: Record<string, string> = {}) {
  const client = principal === 'app' ? api.asApp() : api.asUser();
  const res = await client.requestJira(r, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...extraHeaders },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Json | null = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}
const must = <R extends { status: number; text: string }>(r: R, what: string): R => {
  if (r.status >= 300) throw new Error(`${what} failed (${r.status}): ${r.text.slice(0, 200)}`);
  return r;
};

export async function demoState(): Promise<DemoState | null> {
  return ((await kvs.get(KEY)) as DemoState | undefined) ?? null;
}

export async function demoProjects() {
  const r = await call('user', 'GET', route`/rest/api/3/project/search?maxResults=100&orderBy=name`);
  const values = (r.json?.values ?? []) as Json[];
  return {
    support: values.filter((p) => p.projectTypeKey === 'service_desk').map((p) => ({ key: p.key, name: p.name })),
    product: values.filter((p) => p.projectTypeKey === 'software').map((p) => ({ key: p.key, name: p.name })),
  };
}

async function issueTypes(project: string, principal: 'app' | 'user') {
  const r = await call(principal, 'GET', route`/rest/api/3/issue/createmeta/${project}/issuetypes?maxResults=50`);
  return ((r.json?.issueTypes ?? r.json?.values ?? []) as Json[]).filter((t) => !t.subtask);
}

const doc = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

export async function loadDemo(supportProject: string, productProject: string): Promise<DemoState> {
  if (await demoState()) throw new Error('A demo scenario already exists. Remove it first.');
  const settings = await getSettings();
  const today = civilInZone(new Date().toISOString(), settings.timeZone);
  const { year, q } = quarterOf(today);
  const nq = q === 4 ? { year: year + 1, q: 1 } : { year, q: q + 1 };
  const qEnd = quarterEnd(nq.year, nq.q);
  const qLabel = `Q${nq.q}`;
  const monthName = new Date(`${qEnd}T00:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  const dueOnTrack = addDays(qEnd, -19);
  const dueSlipped = addDays(qEnd, 51);

  // ---- product side (as the user, like a PM) ----
  const productTypes = await issueTypes(productProject, 'user');
  const epicType = productTypes.find((t) => t.name === 'Epic') ?? productTypes[0];
  const workType = productTypes.find((t) => ['Story', 'Task'].includes(t.name)) ?? productTypes.find((t) => t.name !== 'Epic') ?? productTypes[0];
  if (!epicType || !workType) throw new Error(`Cannot create issues in ${productProject}.`);
  const epic = must(await call('user', 'POST', route`/rest/api/3/issue`, { fields: {
    project: { key: productProject }, issuetype: { id: epicType.id }, summary: 'Bulk export v2 (Nexura demo)', labels: [LABEL], duedate: dueOnTrack,
    description: doc(`New export engine: no row limits, scheduled exports, column mapping. Target: ${qLabel} ${nq.year}.`),
  } }), 'Creating the epic').json!.key as string;
  const work: string[] = [];
  for (const summary of ['CSV export times out above 50k rows', 'Scheduled exports to customer S3 buckets', 'Export column mapping UI']) {
    const r = must(await call('user', 'POST', route`/rest/api/3/issue`, { fields: {
      project: { key: productProject }, issuetype: { id: workType.id }, summary, labels: [LABEL], ...(workType.name !== 'Epic' ? { parent: { key: epic } } : {}),
    } }), `Creating "${summary}"`);
    work.push(r.json!.key as string);
  }

  // ---- customer organizations (as the app) ----
  const sd = (await call('app', 'GET', route`/rest/servicedeskapi/servicedesk?limit=100`, undefined, { 'X-ExperimentalApi': 'opt-in' })).json?.values?.find((s: Json) => s.projectKey === supportProject);
  if (!sd) throw new Error(`${supportProject} is not a service project.`);
  const orgs: { id: string; name: string; contact: string }[] = [];
  for (const [name, contact] of [['Northwind Logistics', 'Dana'], ['Acme Health', 'Priya'], ['Brightline Retail', 'Marco']] as const) {
    const existing = (await call('app', 'GET', route`/rest/servicedeskapi/organization?limit=100`, undefined, { 'X-ExperimentalApi': 'opt-in' })).json?.values?.find((o: Json) => o.name === name);
    const org = existing ?? must(await call('app', 'POST', route`/rest/servicedeskapi/organization`, { name }, { 'X-ExperimentalApi': 'opt-in' }), `Creating organization ${name}`).json;
    await call('app', 'POST', route`/rest/servicedeskapi/servicedesk/${String(sd.id)}/organization`, { organizationId: Number(org.id) }, { 'X-ExperimentalApi': 'opt-in' });
    orgs.push({ id: String(org.id), name, contact });
  }

  // ---- support requests (reported by the app, so the user's replies count as internal promises) ----
  const reqTypes = await issueTypes(supportProject, 'app');
  const reqType = reqTypes[0];
  if (!reqType) throw new Error(`Cannot create requests in ${supportProject}.`);
  const ids = await fieldIds();
  const scenario = [
    { org: orgs[0]!, work: work[0]!, summary: 'Large shipment exports keep failing (demo)', description: 'Our nightly export fails above ~50k rows and blocks month-end reporting.',
      reply: `Thanks ${orgs[0]!.contact}, I've confirmed this with the product team: the new bulk export engine ships in ${qLabel}, and it removes the 50k row limit entirely.` },
    { org: orgs[1]!, work: work[1]!, summary: 'Need scheduled exports to our S3 bucket (demo)', description: 'Compliance wants exports delivered to our own S3 bucket on a schedule.',
      reply: `Good news, ${orgs[1]!.contact}: scheduled S3 exports are part of the export overhaul, which is planned for ${qLabel} ${nq.year}.` },
    { org: orgs[2]!, work: work[2]!, summary: 'Can we choose which columns are exported? (demo)', description: 'We only need 6 of the 40 columns and re-map them by hand every week.',
      reply: `${orgs[2]!.contact}, column mapping is coming with the new export experience, and we'll have it in your hands by the end of ${monthName}.` },
  ];
  const requests: string[] = [];
  for (const s of scenario) {
    const fields: Json = { project: { key: supportProject }, issuetype: { id: reqType.id }, summary: s.summary, labels: [LABEL], description: doc(s.description) };
    let created = await call('app', 'POST', route`/rest/api/3/issue`, { fields: { ...fields, ...(ids.organizations ? { [ids.organizations]: [Number(s.org.id)] } : {}) } });
    if (created.status >= 300) created = must(await call('app', 'POST', route`/rest/api/3/issue`, { fields }), `Creating request "${s.summary}"`);
    const key = created.json!.key as string;
    if (ids.organizations) await call('app', 'PUT', route`/rest/api/3/issue/${key}`, { fields: { [ids.organizations]: [Number(s.org.id)] } });
    must(await call('user', 'POST', route`/rest/api/3/issueLink`, { type: { name: 'Relates' }, inwardIssue: { key }, outwardIssue: { key: s.work } }), `Linking ${key}`);
    requests.push(key);
  }
  // Replies last, as the user: these are the promises Nexura will find.
  for (let i = 0; i < scenario.length; i++) {
    const key = requests[i]!;
    const r = await call('user', 'POST', route`/rest/servicedeskapi/request/${key}/comment`, { body: scenario[i]!.reply, public: true });
    if (r.status >= 300) must(await call('user', 'POST', route`/rest/api/3/issue/${key}/comment`, { body: doc(scenario[i]!.reply) }), `Replying on ${key}`);
  }

  const state: DemoState = {
    supportProject, productProject, epicKey: epic, workKeys: work, requestKeys: requests, orgIds: orgs.map((o) => o.id),
    quarterLabel: `${qLabel} ${nq.year}`, dueOnTrack, dueSlipped, createdAt: new Date().toISOString(),
  };
  await kvs.set(KEY, state);
  return state;
}

/** The PM's move (as the user, so the PM comment and evidence name them). */
export async function simulateDemo(direction: 'break' | 'restore'): Promise<DemoState> {
  const s = await demoState();
  if (!s) throw new Error('Load the demo scenario first.');
  must(await call('user', 'PUT', route`/rest/api/3/issue/${s.epicKey}`, { fields: { duedate: direction === 'break' ? s.dueSlipped : s.dueOnTrack } }), 'Moving the epic');
  return s;
}

export async function removeDemo(): Promise<{ removed: number }> {
  const s = await demoState();
  if (!s) return { removed: 0 };
  await ensureSchema();
  let removed = 0;
  for (const key of [...s.requestKeys, ...s.workKeys, s.epicKey]) {
    const r = await call('user', 'DELETE', route`/rest/api/3/issue/${key}?deleteSubtasks=true`);
    if (r.status < 300 || r.status === 404) removed++;
  }
  for (const id of s.orgIds) await call('app', 'DELETE', route`/rest/servicedeskapi/organization/${id}`, undefined, { 'X-ExperimentalApi': 'opt-in' });
  // Deleting an issue does not emit comment-deleted events: purge the derived promises explicitly.
  await deleteBySourceIssues(s.requestKeys);
  await kvs.delete(KEY);
  await notifyChanged(s.requestKeys, 'demo_removed');
  return { removed };
}
