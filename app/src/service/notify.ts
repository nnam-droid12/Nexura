/** Live updates: one global Realtime channel; the UI also polls the activity feed as a fallback. */
import { publishGlobal } from '@forge/realtime';
import { syncIssueProperties } from './issue-props';

export const CHANNEL = 'nexura-ledger';

export async function notifyChanged(issueKeys: string[], kind: string): Promise<void> {
  // Keep the JQL-searchable `nexura` property and the sidebar badge in step with the ledger.
  await syncIssueProperties(issueKeys);
  try {
    await publishGlobal(CHANNEL, { kind, issueKeys: [...new Set(issueKeys)].slice(0, 50), at: new Date().toISOString() });
  } catch (e) {
    // Realtime is best effort; the UI's poll will pick the change up.
    console.warn(`[nexura] realtime publish failed: ${String(e)}`);
  }
}
