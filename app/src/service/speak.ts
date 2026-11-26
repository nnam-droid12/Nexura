/**
 * Nexura speaks up inside Jira, as the Nexura app user.
 * Notes on support tickets are INTERNAL (sd.public.comment internal=true) and are never visible to customers.
 * Every note is posted at most once per (kind, promise, state, evidence) so repeated events stay quiet.
 */
import api, { getAppContext, route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  changeNote,
  coachNote,
  confirmNote,
  pmImpactNote,
  recordedNote,
  textHash,
  type NoteLinks,
  type NotePromise,
} from '@nexura/core';
import type { LedgerPromise } from '../db/mapping';
import type { Settings } from '../settings';

type Doc = ReturnType<typeof recordedNote>;

export async function noteLinks(): Promise<NoteLinks> {
  const site = ((await kvs.get('nexura:site-url')) as string | undefined) ?? null;
  let nexura: string | null = null;
  try {
    // environmentAri = ari:cloud:ecosystem::environment/{appId}/{environmentId}
    const env = String(getAppContext().environmentAri ?? '');
    const m = /environment\/([^/]+)\/([^/]+)$/.exec(env);
    if (site && m) nexura = `${site}/jira/apps/${m[1]}/${m[2]}`;
  } catch { /* outside an invocation */ }
  return { site, nexura };
}

/** Post a comment as the app. `internal` marks it as a JSM internal note. */
export async function postComment(issueKey: string, body: Doc, internal: boolean): Promise<boolean> {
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

/** True the first time a key is seen. */
async function once(key: string): Promise<boolean> {
  // KVS keys allow only [A-Za-z0-9:._ -#]; hash the logical key so ids/timestamps of any shape are safe.
  const k = `nexura:said:${key.split(':')[0]}:${textHash(key)}:${key.length}`;
  if (await kvs.get(k)) return false;
  await kvs.set(k, new Date().toISOString());
  return true;
}

const asNote = (p: LedgerPromise): NotePromise => p;
const internalFor = (p: LedgerPromise) => p.sourceType === 'jsm_reply';
const evidenceKey = (p: LedgerPromise) => p.evidence[p.evidence.length - 1]?.at ?? p.updatedAt;

/** After a comment is processed: recorded (1), ask-for-missing (4) and coach (9) notes, one comment per kind. */
export async function speakOnRecord(promises: LedgerPromise[], settings: Settings): Promise<void> {
  if (!promises.length) return;
  const links = await noteLinks();
  const issueKey = promises[0]!.sourceIssueKey;
  const internal = internalFor(promises[0]!);
  const coach = promises.filter((p) => p.state === 'broken' || p.state === 'at_risk');
  const confirm = promises.filter((p) => p.state === 'needs_confirmation');
  const recorded = promises.filter((p) => p.state === 'open');

  if (settings.notes.coach) {
    for (const p of coach) if (await once(`coach:${p.id}`)) await postComment(issueKey, coachNote(asNote(p), links), internal);
  }
  if (settings.notes.askMissing) {
    for (const p of confirm) if (await once(`ask:${p.id}`)) await postComment(issueKey, confirmNote(asNote(p), links), internal);
  }
  if (settings.notes.recorded && recorded.length) {
    const fresh: LedgerPromise[] = [];
    for (const p of recorded) if (await once(`rec:${p.id}`)) fresh.push(p);
    if (fresh.length) await postComment(issueKey, recordedNote(fresh.map(asNote), links), internal);
  }
}

export interface Transition { before: LedgerPromise; after: LedgerPromise }

/** After a plan change: broken / at risk / recovered notes on support tickets (2) and one impact comment for the PM (4). */
export async function speakOnChange(transitions: Transition[], settings: Settings, change: { changedIssueKey?: string | null; actor?: string | null; cause?: string[] }): Promise<void> {
  if (!transitions.length) return;
  const links = await noteLinks();
  if (settings.notes.breaks) {
    for (const { before, after } of transitions) {
      const notable = after.state === 'broken' || after.state === 'at_risk' || ((before.state === 'broken' || before.state === 'at_risk') && after.state === 'open');
      if (!notable) continue;
      if (!(await once(`chg:${after.id}:${after.state}:${evidenceKey(after)}`))) continue;
      await postComment(after.sourceIssueKey, changeNote(asNote(after), links, change), internalFor(after));
    }
  }
  const newlyBroken = transitions.filter((x) => x.after.state === 'broken' && x.before.state !== 'broken').map((x) => x.after);
  if (settings.notes.pmComments && change.changedIssueKey && newlyBroken.length) {
    const key = `pm:${change.changedIssueKey}:${newlyBroken.map((p) => p.id).sort().join(',')}:${newlyBroken.map(evidenceKey).sort().join(',')}`;
    if (await once(key)) await postComment(change.changedIssueKey, pmImpactNote(change.changedIssueKey, newlyBroken.map(asNote), links, change), false);
  }
}
