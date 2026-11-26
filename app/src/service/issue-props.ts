/**
 * Native Jira presence:
 *  - a JQL-searchable issue property `nexura` on every issue a promise is made on or depends on
 *    (nexuraBroken > 0, nexuraAtRisk > 0, nexuraPromises > 0, nexuraStatus = "broken", nexuraCustomers ~ "Acme")
 *  - the dynamic status of the "Promises" issue-context badge.
 */
import api, { route } from '@forge/api';
import { listForIssue } from '../db/ledger';
import type { LedgerPromise } from '../db/mapping';

export interface IssueSummary { total: number; broken: number; atRisk: number; possible: number; onTrack: number; worst: string; customers: string }

export function summarise(promises: LedgerPromise[]): IssueSummary {
  const live = promises.filter((p) => p.state !== 'dismissed');
  const n = (s: string) => live.filter((p) => p.state === s).length;
  const broken = n('broken');
  const atRisk = n('at_risk');
  const possible = n('needs_confirmation');
  const onTrack = n('open');
  const worst = broken ? 'broken' : atRisk ? 'at_risk' : possible ? 'possible' : onTrack ? 'on_track' : live.length ? 'handled' : 'none';
  const customers = [...new Set(live.map((p) => p.customer.orgName).filter((c): c is string => !!c))].join(', ');
  return { total: live.length, broken, atRisk, possible, onTrack, worst, customers };
}

/** Write the summary as the `nexura` issue property (as the app). Best effort. */
export async function syncIssueProperties(issueKeys: string[]): Promise<void> {
  for (const key of [...new Set(issueKeys)].slice(0, 30)) {
    try {
      const s = summarise(await listForIssue(key));
      await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/nexura`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(s),
      });
    } catch (e) {
      console.warn(`[nexura] property sync failed for ${key}: ${String(e)}`);
    }
  }
}

/** jira:issueContext dynamicProperties: the badge next to "Promises". */
export async function contextStatus(payload: { extension?: { issue?: { key?: string } } }) {
  const key = payload?.extension?.issue?.key;
  if (!key) return {};
  const s = summarise(await listForIssue(key));
  if (!s.total) return { label: 'Promises', status: { type: 'lozenge', value: { label: 'none', type: 'default' } } };
  const status = s.broken ? { label: `${s.broken} broken`, type: 'removed' }
    : s.atRisk ? { label: `${s.atRisk} at risk`, type: 'moved' }
    : s.possible ? { label: `${s.possible} to confirm`, type: 'new' }
    : s.onTrack ? { label: `${s.onTrack} on track`, type: 'inprogress' }
    : { label: `${s.total} handled`, type: 'success' };
  return { label: 'Promises', status: { type: 'lozenge', value: status } };
}
