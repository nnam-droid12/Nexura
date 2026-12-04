/**
 * Hand a complaint's photos to the Nexura Photo Inspector agent.
 *
 * Jira does not offer agents on service-project work items yet, so Nexura opens a linked work item in an
 * ordinary inspection space (Settings: "Space for photo inspections"); a person then hands it to the agent. The agent
 * reads the photos from the complaint itself through the "Complaint: KEY" line, so nothing is copied, and
 * after a person approves it posts the findings back on the complaint.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { EscapeRecord } from '../db/quality';
import { chooseIssueType } from './escape';

const AGENT_NAME = 'Nexura Photo Inspector';
const IMAGE = /^image\/(jpeg|png|webp|heic|heif)$/i;
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

/** The agent's Jira account (an app user). Cached, since it does not change. */
export async function agentAccountId(): Promise<string | null> {
  const cached = (await kvs.get('nexura:inspector-account')) as string | undefined;
  if (cached) return cached;
  const res = await api.asApp().requestJira(route`/rest/api/3/user/search?query=${AGENT_NAME}&maxResults=20`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) { console.warn(`[nexura] agent lookup failed: ${res.status}`); return null; }
  const users = (await res.json()) as { accountId: string; displayName?: string; accountType?: string }[];
  const agent = users.find((u) => u.displayName === AGENT_NAME) ?? users.find((u) => u.displayName?.startsWith(AGENT_NAME));
  if (!agent) { console.log('[nexura] Photo Inspector agent not installed on this site'); return null; }
  await kvs.set('nexura:inspector-account', agent.accountId);
  return agent.accountId;
}

async function photoNames(issueKey: string): Promise<string[]> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=attachment`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return [];
  const j = (await res.json()) as { fields?: { attachment?: { filename: string; mimeType: string }[] } };
  return (j.fields?.attachment ?? []).filter((a) => IMAGE.test(a.mimeType)).map((a) => a.filename);
}

const para = (text: string, marks?: { type: string }[]) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] });

/**
 * Opens the inspection work item once per complaint and links it. It is not assigned here: Jira starts an
 * agent only when a person (or an automation rule) hands it the work, so `assignInspector` runs as the user.
 * Returns the inspection key, or null when there is nothing to do.
 */
export async function requestPhotoInspection(complaintKey: string, record: EscapeRecord, space: string, headline: string): Promise<string | null> {
  if (!space || record.inspection?.key) return record.inspection?.key ?? null;
  const photos = await photoNames(complaintKey);
  if (!photos.length) return null;
  const type = await chooseIssueType(space, 'Task', false);
  if (!type) { console.warn(`[nexura] no usable work type in ${space} for photo inspections`); return null; }

  const description = {
    type: 'doc', version: 1,
    content: [
      para(`Complaint: ${complaintKey}`),
      para(`Inspect the ${photos.length} photo${photos.length > 1 ? 's' : ''} on ${complaintKey} (${photos.join(', ')}): describe any visible defect, read the box labels and check them against the complaint.`),
      para('Created by Nexura. The findings are posted to the complaint only after a person approves them.', [{ type: 'em' }]),
    ],
  };
  const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
    method: 'POST', headers: JSON_HEADERS,
    body: JSON.stringify({ fields: { project: { key: space }, issuetype: { id: type.id }, summary: `Photo inspection for ${complaintKey}: ${headline}`.slice(0, 250), description, labels: ['nexura-photo-inspection'] } }),
  });
  if (res.status >= 300) { console.warn(`[nexura] could not open a photo inspection in ${space}: ${res.status} ${(await res.text()).slice(0, 300)}`); return null; }
  const key = ((await res.json()) as { key: string }).key;
  record.inspection = { key, assigned: false, at: new Date().toISOString() };

  const link = await api.asApp().requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST', headers: JSON_HEADERS,
    body: JSON.stringify({ type: { name: 'Relates' }, inwardIssue: { key }, outwardIssue: { key: complaintKey } }),
  });
  if (link.status >= 300) console.warn(`[nexura] could not link ${key} to ${complaintKey}: ${link.status}`);

  console.log(`[nexura] ${complaintKey}: photo inspection ${key} opened`);
  return key;
}

/**
 * Hands the inspection to the agent as the signed-in user (a person's assignment is what starts the agent).
 * If it is already assigned to the agent, it is unassigned first so the agent starts a fresh session.
 */
export async function assignInspector(inspectionKey: string): Promise<void> {
  const agent = await agentAccountId();
  if (!agent) throw new Error('The Nexura Photo Inspector app is not installed on this site.');
  const cur = await api.asUser().requestJira(route`/rest/api/3/issue/${inspectionKey}?fields=assignee`, { headers: { Accept: 'application/json' } });
  if (cur.status !== 200) throw new Error(`You cannot open ${inspectionKey}.`);
  const assignee = ((await cur.json()) as { fields?: { assignee?: { accountId?: string } | null } }).fields?.assignee?.accountId;
  if (assignee === agent) await api.asUser().requestJira(route`/rest/api/3/issue/${inspectionKey}/assignee`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ accountId: null }) });
  const a = await api.asUser().requestJira(route`/rest/api/3/issue/${inspectionKey}/assignee`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ accountId: agent }) });
  if (a.status >= 300) throw new Error(`Jira did not let you assign ${inspectionKey} to the Photo Inspector (${a.status}).`);
  console.log(`[nexura] ${inspectionKey}: handed to the Photo Inspector by a user`);
}
