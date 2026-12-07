/**
 * The living 8D report: one Confluence page per complaint, linked from the complaint, and
 * rewritten by Nexura whenever the escape changes (analysis, milestones, 8D edits, tasks).
 * The first publish runs as the engineer (their Confluence permissions); later refreshes run
 * as the app and are skipped quietly if Confluence refuses.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { eightDReportHtml, eightDTitle } from '@nexura/core';
import { currentAnalysis } from './escape';
import { getSettings } from '../settings';
import { noteLinks } from './speak';

type Who = 'app' | 'user';
const req = (who: Who) => (who === 'app' ? api.asApp() : api.asUser());
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };
interface PageRef { pageId: string; url: string; spaceKey: string; title: string; at: string }
const refKey = (issueKey: string) => `nexura:report:${issueKey}`;
export const reportRef = async (issueKey: string) => ((await kvs.get(refKey(issueKey))) as PageRef | undefined) ?? null;

async function taskStates(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ jql: `key in (${keys.join(',')})`, fields: ['status'], maxResults: 100 }) });
  if (res.status !== 200) return new Set();
  const j = (await res.json()) as { issues?: { key: string; fields: { status?: { statusCategory?: { key?: string } } } }[] };
  return new Set((j.issues ?? []).filter((i) => i.fields.status?.statusCategory?.key === 'done').map((i) => i.key));
}

/** Create or update the 8D page. Returns the page link. */
export async function publishReport(issueKey: string, who: Who): Promise<PageRef> {
  const cur = await currentAnalysis(issueKey);
  if (!cur?.analysis.escape) throw new Error(`${issueKey} is not a tracked quality escape.`);
  const q = (await getSettings()).quality;
  const existing = await reportRef(issueKey);
  const spaceKey = existing?.spaceKey ?? q.confluenceSpace;
  if (!spaceKey) throw new Error('Set the Confluence space for 8D reports in Nexura settings first.');
  const links = await noteLinks();
  const done = await taskStates(cur.record.tasks.map((t) => t.key));
  const html = eightDReportHtml({
    analysis: cur.analysis, world: cur.world, eightD: cur.record.eightD, sorts: cur.record.sorts, complaintKey: issueKey, site: links.site,
    tasks: cur.record.tasks.map((t) => ({ key: t.key, title: t.title, done: done.has(t.key) })), supplier: q.supplierName || undefined, now: new Date(),
  });
  const title = eightDTitle({ analysis: cur.analysis, world: cur.world, complaintKey: issueKey });
  const body = { representation: 'storage', value: html };

  let pageId = existing?.pageId;
  let webui = '';
  if (pageId) {
    const got = await req(who).requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } });
    if (got.status === 200) {
      const page = (await got.json()) as { version?: { number?: number } };
      const put = await req(who).requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
        method: 'PUT', headers: JSON_HEADERS,
        body: JSON.stringify({ id: pageId, status: 'current', title, body, version: { number: (page.version?.number ?? 1) + 1, message: 'Updated by Nexura' } }),
      });
      if (put.status >= 300) throw new Error(`Confluence did not accept the update (${put.status}): ${(await put.text()).slice(0, 200)}`);
      webui = ((await put.json()) as { _links?: { webui?: string } })._links?.webui ?? '';
    } else if (got.status === 404) {
      pageId = undefined; // the page was deleted: create it again
    } else {
      throw new Error(`Confluence refused to open the 8D page (${got.status}).`);
    }
  }
  if (!pageId) {
    const sp = await req(who).requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`, { headers: { Accept: 'application/json' } });
    const space = sp.status === 200 ? ((await sp.json()) as { results?: { id: string }[] }).results?.[0] : undefined;
    if (!space) throw new Error(`Confluence space ${spaceKey} was not found, or you cannot see it (${sp.status}).`);
    const res = await req(who).requestConfluence(route`/wiki/api/v2/pages`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ spaceId: space.id, status: 'current', title, body }) });
    if (res.status >= 300) throw new Error(`Confluence did not create the page (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const page = (await res.json()) as { id: string; _links?: { webui?: string; base?: string } };
    pageId = page.id;
    webui = page._links?.webui ?? '';
  }
  const url = links.site && webui ? `${links.site}/wiki${webui}` : existing?.url ?? '';
  const ref: PageRef = { pageId: pageId!, url, spaceKey, title, at: new Date().toISOString() };
  await kvs.set(refKey(issueKey), ref);
  if (!existing || existing.pageId !== pageId) {
    await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
      method: 'POST', headers: JSON_HEADERS,
      body: JSON.stringify({ globalId: `nexura-8d-${issueKey}`, application: { type: 'com.atlassian.confluence', name: 'Confluence' }, relationship: '8D report', object: { url, title } }),
    });
  }
  return ref;
}

/** After any change: refresh the page if there is one. Never throws. */
export async function refreshReport(issueKey: string): Promise<void> {
  if (!(await reportRef(issueKey))) return;
  try { await publishReport(issueKey, 'app'); } catch (e) { console.warn(`[nexura] 8D page for ${issueKey} not refreshed: ${e instanceof Error ? e.message : String(e)}`); }
}
