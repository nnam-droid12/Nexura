import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Button, EmptyState, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, useProductContext } from '@forge/react';
import { call, useLiveRefresh } from '../shared/ui';
import { EscapeView, type EscapeViewModel } from '../shared/escape';
import { EightDCard } from '../shared/eightd';
import { CrewTaskView } from '../shared/crew';

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key as string | undefined;
  const [escape, setEscape] = useState<EscapeViewModel | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState<{ canSkip: boolean; skippedHours: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [isTask, setIsTask] = useState<boolean | undefined>(undefined);

  const load = useCallback(async () => {
    if (!issueKey) return;
    try {
      const r = await call<{ escape: EscapeViewModel | null; reading?: boolean; demo?: { canSkip: boolean; skippedHours: number } }>('escape.get', { issueKey });
      setEscape(r.escape);
      setReading(!r.escape && !!r.reading);
      setDemo(r.demo ?? null);
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [issueKey]);
  useEffect(() => { void load(); }, [load]);
  // A complaint that just arrived: look again every few seconds until the analysis is there.
  useEffect(() => {
    if (!reading) return undefined;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [reading, load]);
  useLiveRefresh(() => void load(), (keys) => !!issueKey && keys.includes(issueKey));

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setNote(null);
    try { const m = await fn(); await load(); setNote(m); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const milestone = (m: 'containment' | 'interim' | 'final') => void run(async () => {
    await call('escape.milestone', { issueKey, milestone: m });
    return m === 'containment' ? 'Containment confirmed. The clock is stopped and the time is recorded.' : m === 'interim' ? 'Interim 8D recorded as sent.' : '8D recorded as closed.';
  });
  const skip = (hours: number) => void run(async () => {
    const r = await call<{ skippedHours: number; lineStop?: string }>('escape.skip', { issueKey, hours });
    return `Demo time moved ${hours} h ahead (${r.skippedHours} h in total). The clocks, countdown and cost now show that moment${r.lineStop ? `; line stop: ${r.lineStop}` : ''}.`;
  });
  const reanalyse = () => void run(async () => {
    const r = await call<{ status: string; tasks?: number }>('escape.analyse', { issueKey });
    return r.status === 'analysed' ? `Re-analysed from the request: ${r.tasks ?? 0} containment tasks.` : 'Nothing on this request looks like a quality complaint.';
  });

  if (escape === undefined && !error) return <Inline alignInline="center"><Spinner label="Loading" /></Inline>;
  return (
    <Stack space="space.200">
      {error && <SectionMessage appearance="error" title="Nexura could not load this ticket"><Text>{error}</Text></SectionMessage>}
      {note && <SectionMessage appearance="success"><Text>{note}</Text></SectionMessage>}
      {!isTask && <Inline><Button isDisabled={busy} onClick={reanalyse}>Re-analyse from the request</Button></Inline>}
      {escape && demo?.canSkip && (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance="new">Demo time{demo.skippedHours ? ` +${demo.skippedHours} h` : ''}</Lozenge>
          <Button appearance="subtle" isDisabled={busy} onClick={() => skip(2)}>Skip ahead 2 h</Button>
          <Button appearance="subtle" isDisabled={busy} onClick={() => skip(4)}>Skip ahead 4 h</Button>
        </Inline>
      )}
      {escape && <EscapeView e={escape} busy={busy} onMilestone={milestone} />}
      {escape && issueKey && <EightDCard issueKey={issueKey} />}
      {escape === null && issueKey && <CrewTaskView issueKey={issueKey} onResolved={setIsTask} />}
      {escape === null && isTask === false && reading && <Inline space="space.100" alignBlock="center"><Spinner label="Reading" /><Text>Nexura is reading this request and tracing the parts. This takes a few seconds.</Text></Inline>}
      {escape === null && isTask === false && !reading && <EmptyState header="No quality escape found" description="When a customer reports bad parts in a quality service project, Nexura traces the lots, starts the customer's clocks and creates the containment tasks here." />}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
