import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, { Button, ButtonGroup, EmptyState, Heading, Inline, SectionMessage, Spinner, Stack, Text, useProductContext } from '@forge/react';
import { byUrgency, call, DraftModal, GraphModal, PromiseCard, useLiveRefresh, type PromiseView } from '../shared/ui';
import { EscapeView, type EscapeViewModel } from '../shared/escape';
import { EightDCard } from '../shared/eightd';

interface PanelData { issueKey: string; mode: string; promises: PromiseView[]; latestActivity: number }

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key as string | undefined;
  const [data, setData] = useState<PanelData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [drafting, setDrafting] = useState<PromiseView | null>(null);
  const [why, setWhy] = useState<PromiseView | null>(null);
  const latest = useRef(0);
  const [escape, setEscape] = useState<EscapeViewModel | null>(null);
  const [escapeError, setEscapeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!issueKey) return;
    try {
      const [d, q] = await Promise.all([call<PanelData>('issue.promises', { issueKey }), call<{ escape: EscapeViewModel | null }>('escape.get', { issueKey }).then((r) => ({ ...r, failed: null as string | null })).catch((e) => ({ escape: null, failed: e instanceof Error ? e.message : String(e) }))]);
      setEscape(q.escape);
      setEscapeError(q.failed);
      latest.current = d.latestActivity;
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [issueKey]);

  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), latest, (keys) => !!issueKey && keys.includes(issueKey));

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    try { const msg = await fn(); if (msg) setNote(msg); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const act = (id: string, action: string) => run(async () => { await call('promise.act', { id, action }); });
  const scan = () => run(async () => {
    const r = await call<{ scanned: number; promises: number }>('issue.scan', { issueKey });
    return `Scanned ${r.scanned} comment${r.scanned === 1 ? '' : 's'}; ${r.promises} promise${r.promises === 1 ? '' : 's'} found.`;
  });
  const review = () => run(async () => {
    await call('issue.review', { issueKey });
    return 'Promise review posted as an internal note on this ticket.';
  });
  const recheck = () => run(async () => {
    const r = await call<{ checked: number; changed: unknown[] }>('issue.recheck', { issueKey });
    return `Re-checked ${r.checked} promise${r.checked === 1 ? '' : 's'} against the current plan; ${r.changed.length} changed.`;
  });

  const milestone = (m: 'containment' | 'interim' | 'final') => run(async () => {
    await call('escape.milestone', { issueKey, milestone: m });
    return m === 'containment' ? 'Containment confirmed. The clock is stopped and the time is recorded.' : m === 'interim' ? 'Interim 8D recorded as sent.' : '8D recorded as closed.';
  });
  const reanalyse = () => run(async () => {
    const r = await call<{ status: string; tasks?: number }>('escape.analyse', { issueKey });
    return r.status === 'analysed' ? `Re-analysed from the request: ${r.tasks ?? 0} containment tasks.` : `Nothing to analyse (${r.status.replace(/_/g, ' ')}).`;
  });

  if (error && !data) return <SectionMessage appearance="error" title="Nexura could not load promises"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Inline alignInline="center"><Spinner label="Loading promises" /></Inline>;

  const active = [...data.promises].filter((p) => p.state !== 'dismissed').sort(byUrgency);
  const broken = active.filter((p) => p.state === 'broken').length;
  const atRisk = active.filter((p) => p.state === 'at_risk').length;

  return (
    <Stack space="space.200">
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {note && <SectionMessage appearance="success"><Text>{note}</Text></SectionMessage>}
      {escapeError && <SectionMessage appearance="error" title="The quality escape view could not load"><Text>{escapeError}</Text></SectionMessage>}
      <Inline><Button isDisabled={busy} onClick={reanalyse}>Re-analyse from the request</Button></Inline>
      {escape && <EscapeView e={escape} busy={busy} onMilestone={milestone} />}
      {escape && issueKey && <EightDCard issueKey={issueKey} />}
      {escape && active.length > 0 && <Heading as="h4">Promises made to the customer</Heading>}
      {escape && active.length === 0 ? null : active.length === 0 ? (
        <EmptyState
          header="No promises on this ticket"
          description="When someone tells a customer when something will happen (“fixed in 3.2”, “by Friday”, “in Q1”), Nexura records it here and warns you if the plan changes."
          primaryAction={<Button isDisabled={busy} onClick={scan}>Scan existing comments</Button>}
        />
      ) : (
        <>
          <Inline space="space.100" alignBlock="center" spread="space-between">
            <Heading as="h4">{active.length} promise{active.length === 1 ? '' : 's'}{broken ? ` · ${broken} broken` : ''}{atRisk ? ` · ${atRisk} at risk` : ''}</Heading>
            <ButtonGroup>
              <Button appearance="subtle" isDisabled={busy} onClick={review}>Post promise review</Button>
              <Button appearance="subtle" isDisabled={busy} onClick={recheck}>Re-check now</Button>
              <Button appearance="subtle" isDisabled={busy} onClick={scan}>Rescan comments</Button>
            </ButtonGroup>
          </Inline>
          {active.map((p) => <PromiseCard key={p.id} p={p} onAct={act} onDraft={setDrafting} onWhy={setWhy} busy={busy} showSource={p.sourceIssueKey !== issueKey} />)}
        </>
      )}
      <GraphModal promise={why} onClose={() => setWhy(null)} />
      <DraftModal
        {...(issueKey ? { replyOn: issueKey } : {})}
        promise={drafting}
        onClose={() => setDrafting(null)}
        onSent={(p) => { setDrafting(null); setNote(`Update posted to ${p.sourceIssueKey}. The promise is marked “Customer updated”.`); void load(); }}
      />
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
