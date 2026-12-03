/** Live updates: one global Realtime channel; the UI also polls as a fallback. */
import { publishGlobal } from '@forge/realtime';

export const CHANNEL = 'nexura-ledger';

export async function notifyChanged(issueKeys: string[], kind: string): Promise<void> {
  try {
    await publishGlobal(CHANNEL, { kind, issueKeys: [...new Set(issueKeys)].slice(0, 50), at: new Date().toISOString() });
  } catch (e) {
    console.warn(`[nexura] realtime publish failed: ${String(e)}`);
  }
}
