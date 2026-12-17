/**
 * What the signed-in person may do, asked of Jira every time. Nexura writes to Jira as the app, so every
 * action a person starts is checked here first: seeing a ticket is not enough to change it.
 */
import api, { route } from '@forge/api';

const H = { headers: { Accept: 'application/json' } };

/** Which of these tickets the person can see. */
export async function canSee(keys: string[]): Promise<Set<string>> {
  const ok = new Set<string>();
  const real = [...new Set(keys.filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k)))];
  for (let i = 0; i < real.length; i += 50) {
    const jql = `key in (${real.slice(i, i + 50).join(',')})`;
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=key&maxResults=50`, H);
    if (res.status !== 200) continue;
    for (const it of ((await res.json()) as { issues?: { key: string }[] }).issues ?? []) ok.add(it.key);
  }
  return ok;
}

export async function canEdit(issueKey: string): Promise<boolean> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=EDIT_ISSUES&issueKey=${issueKey}`, H);
  if (res.status !== 200) return false;
  return !!((await res.json()) as { permissions?: { EDIT_ISSUES?: { havePermission?: boolean } } }).permissions?.EDIT_ISSUES?.havePermission;
}

export async function assertCanEdit(issueKey: string): Promise<void> {
  if (!(await canEdit(issueKey))) throw new Error(`You do not have permission to edit ${issueKey}.`);
}
