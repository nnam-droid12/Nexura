/** Nexura writes into Jira as the app. Notes on service requests are internal, never visible to customers. */
import api, { getAppContext, route } from '@forge/api';
import { kvs } from '@forge/kvs';

export interface NoteLinks { site: string | null; nexura: string | null }

async function siteUrl(): Promise<string | null> {
  const cached = (await kvs.get('nexura:site-url')) as string | undefined;
  if (cached) return cached;
  const res = await api.asApp().requestJira(route`/rest/api/3/serverInfo`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return null;
  const url = ((await res.json()) as { baseUrl?: string }).baseUrl ?? null;
  if (url) await kvs.set('nexura:site-url', url);
  return url;
}

export async function noteLinks(): Promise<NoteLinks> {
  const site = await siteUrl();
  let nexura: string | null = null;
  try {
    const env = String(getAppContext().environmentAri ?? '');
    const m = /environment\/([^/]+)\/([^/]+)$/.exec(env);
    if (site && m) nexura = `${site}/jira/apps/${m[1]}/${m[2]}`;
  } catch { /* outside an invocation */ }
  return { site, nexura };
}

/** Post a comment as the app. `internal` marks it as a JSM internal note. */
export async function postComment(issueKey: string, body: unknown, internal: boolean): Promise<boolean> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ body, ...(internal ? { properties: [{ key: 'sd.public.comment', value: { internal: true } }] } : {}) }),
  });
  if (res.status >= 300) {
    console.warn(`[nexura] could not comment on ${issueKey}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return false;
  }
  return true;
}
