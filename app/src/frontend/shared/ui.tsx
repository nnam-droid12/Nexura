/** Bits shared by the ticket panel and the Nexura page. */
import { useEffect, useRef } from 'react';
import { invoke, realtime } from '@forge/bridge';

export const CHANNEL = 'nexura-ledger';

/** Typed resolver call. */
export async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  return (await invoke(name, payload)) as unknown as T;
}

/** Reload on live updates, with a slow poll as a fallback. */
export function useLiveRefresh(load: () => void, relevant: (issueKeys: string[]) => boolean = () => true) {
  const loadRef = useRef(load);
  loadRef.current = load;
  const latest = useRef<number | null>(null);
  useEffect(() => {
    let sub: { unsubscribe: () => void } | undefined;
    realtime
      .subscribeGlobal(CHANNEL, (raw?: string | Record<string, unknown>) => {
        const msg = typeof raw === 'string' ? (JSON.parse(raw) as { issueKeys?: string[] }) : (raw as { issueKeys?: string[] } | undefined);
        if (!msg?.issueKeys?.length || relevant(msg.issueKeys)) loadRef.current();
      })
      .then((s: { unsubscribe: () => void }) => { sub = s; })
      .catch(() => undefined);
    const t = setInterval(async () => {
      try {
        const r = await call<{ latest: number }>('activity.since');
        if (latest.current !== null && r.latest > latest.current) loadRef.current();
        latest.current = r.latest;
      } catch { /* ignore */ }
    }, 15000);
    return () => { clearInterval(t); sub?.unsubscribe(); };
  }, []);
}
