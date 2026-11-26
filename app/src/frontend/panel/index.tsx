import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  EmptyState,
  Heading,
  Inline,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  TextArea,
  User,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke, realtime } from '@forge/bridge';
import type { PromiseView } from '../../resolvers/view';

const CHANNEL = 'nexura-ledger';

/** Typed resolver call. */
async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  return (await invoke(name, payload)) as unknown as T;
}
const ORDER: Record<string, number> = { broken: 0, at_risk: 1, needs_confirmation: 2, open: 3, kept: 4, resolved: 5, dismissed: 6 };
const APPEARANCE: Record<string, 'removed' | 'moved' | 'new' | 'inprogress' | 'success' | 'default'> = {
  broken: 'removed', at_risk: 'moved', needs_confirmation: 'new', open: 'inprogress', kept: 'success', resolved: 'success', dismissed: 'default',
};

const card = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.150' });
const brokenCard = xcss({ borderColor: 'color.border.danger', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.150', backgroundColor: 'color.background.danger' });
const quoteBox = xcss({ borderLeftColor: 'color.border.brand', borderLeftStyle: 'solid', borderLeftWidth: 'border.width.selected', paddingLeft: 'space.100' });

const fmtDate = (d: string | null) => {
  if (!d) return null;
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, day)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};
const fmtWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const EVIDENCE_LABEL: Record<string, string> = {
  fix_version_changed: 'Fix version changed',
  version_release_date_changed: 'Release date changed',
  version_released: 'Version released',
  version_released_without_fix: 'Released without the fix',
  due_date_changed: 'Due date changed',
  parent_changed: 'Parent changed',
  status_changed: 'Status changed',
  resolved_wont_do: 'Work cancelled',
  deadline_passed: 'Deadline passed',
  deadline_near: 'Deadline approaching',
  work_done: 'Work done',
  customer_updated: 'Customer updated',
  manual: 'Flagged',
};

interface PanelData { issueKey: string; mode: string; promises: PromiseView[]; latestActivity: number }
interface DraftState { promise: PromiseView; body: string; quote: string; confirmed: boolean; unverified: string[]; sending: boolean; error?: string }

function PromiseCard({ p, onAct, onDraft, busy }: { p: PromiseView; onAct: (id: string, a: string) => void; onDraft: (p: PromiseView) => void; busy: boolean }) {
  const due = p.promisedVersion ? `${p.promisedVersion}${p.promisedDate ? ` · ${fmtDate(p.promisedDate)}` : ''}` : fmtDate(p.promisedDate);
  const latest = p.evidence[p.evidence.length - 1];
  return (
    <Box xcss={p.state === 'broken' ? brokenCard : card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" spread="space-between">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={APPEARANCE[p.state] ?? 'default'} isBold={p.state === 'broken'}>{p.stateLabel}</Lozenge>
            {p.customer && <Text><Strong>{p.customer}</Strong></Text>}
          </Inline>
          {due && <Text size="small">Promised: <Strong>{due}</Strong></Text>}
        </Inline>
        <Box xcss={quoteBox}>
          <Text>“{p.quote}”</Text>
        </Box>
        <Inline space="space.050" alignBlock="center" shouldWrap>
          <User accountId={p.madeBy} />
          <Text size="small">· {fmtWhen(p.madeAt)} · on </Text>
          {p.sourceUrl ? <Link href={p.sourceUrl}>{p.sourceIssueKey}</Link> : <Text size="small">{p.sourceIssueKey}</Text>}
          {p.target.workItem && p.target.workItem !== p.sourceIssueKey && <Text size="small">· depends on {p.target.workItem}{p.target.epic ? ` (epic ${p.target.epic})` : ''}</Text>}
        </Inline>
        <Text size="small">{p.stateReason}</Text>
        {latest && latest.type !== 'deadline_near' && (
          <Text size="small">
            <Strong>{EVIDENCE_LABEL[latest.type] ?? latest.type}</Strong>
            {latest.before || latest.after ? `: ${latest.before ?? '—'} → ${latest.after ?? '—'}` : ''} ({latest.ref}{latest.at ? `, ${fmtWhen(latest.at)}` : ''})
          </Text>
        )}
        <ButtonGroup>
          {p.isPossible && <Button appearance="primary" isDisabled={busy} onClick={() => onAct(p.id, 'confirm')}>Confirm promise</Button>}
          {p.isPossible && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'dismiss')}>Not a promise</Button>}
          {(p.state === 'broken' || p.state === 'at_risk') && <Button appearance="primary" isDisabled={busy} onClick={() => onDraft(p)}>Draft customer update</Button>}
          {(p.state === 'broken' || p.state === 'at_risk') && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'mark_resolved')}>Mark handled</Button>}
          {(p.state === 'open') && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'dismiss')}>Not a promise</Button>}
          {(p.state === 'dismissed' || p.state === 'resolved') && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'reopen')}>Reopen</Button>}
        </ButtonGroup>
      </Stack>
    </Box>
  );
}

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key as string | undefined;
  const [data, setData] = useState<PanelData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (!issueKey) return;
    try {
      const d = await call<PanelData>('issue.promises', { issueKey });
      latest.current = d.latestActivity;
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [issueKey]);

  useEffect(() => { void load(); }, [load]);

  // Live updates: Realtime push, plus a light activity poll as fallback.
  useEffect(() => {
    if (!issueKey) return;
    let sub: { unsubscribe: () => void } | undefined;
    realtime.subscribeGlobal(CHANNEL, (raw?: string | Record<string, unknown>) => {
      const msg = typeof raw === 'string' ? (JSON.parse(raw) as { issueKeys?: string[] }) : (raw as { issueKeys?: string[] } | undefined);
      if (!msg?.issueKeys || msg.issueKeys.includes(issueKey) || msg.issueKeys.length === 0) void load();
    }).then((s: { unsubscribe: () => void }) => { sub = s; }).catch(() => undefined);
    const t = setInterval(async () => {
      try {
        const r = await call<{ latest: number }>('activity.since', { id: latest.current });
        if (r.latest > latest.current) void load();
      } catch { /* ignore */ }
    }, 20000);
    return () => { clearInterval(t); sub?.unsubscribe(); };
  }, [issueKey, load]);

  const act = async (id: string, action: string) => {
    setBusy(true);
    try { await call('promise.act', { id, action }); await load(); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };

  const openDraft = async (p: PromiseView) => {
    setBusy(true);
    try {
      const d = await call<{ body: string; quote: string }>('promise.draft', { id: p.id });
      setDraft({ promise: p, body: d.body, quote: d.quote, confirmed: false, unverified: [], sending: false });
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };

  const send = async (acknowledgeUnverified = false) => {
    if (!draft) return;
    setDraft({ ...draft, sending: true, error: undefined });
    try {
      const r = await call<{ sent: boolean; unverified?: string[] }>('promise.send', { id: draft.promise.id, body: draft.body, confirmed: draft.confirmed, acknowledgeUnverified });
      if (!r.sent) { setDraft({ ...draft, sending: false, unverified: r.unverified ?? [] }); return; }
      setDraft(null);
      setNote(`Update posted to ${draft.promise.sourceIssueKey}. The promise is marked “Customer updated”.`);
      await load();
    } catch (e) {
      setDraft({ ...draft, sending: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const scan = async () => {
    setBusy(true);
    try {
      const r = await call<{ scanned: number; promises: number }>('issue.scan', { issueKey });
      setNote(`Scanned ${r.scanned} comment${r.scanned === 1 ? '' : 's'}; ${r.promises} promise${r.promises === 1 ? '' : 's'} found.`);
      await load();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };

  const recheck = async () => {
    setBusy(true);
    try {
      const r = await call<{ checked: number; changed: unknown[] }>('issue.recheck', { issueKey });
      setNote(`Re-checked ${r.checked} promise${r.checked === 1 ? '' : 's'} against the current plan; ${r.changed.length} changed.`);
      await load();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };

  if (error && !data) return <SectionMessage appearance="error" title="Nexura could not load promises"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Inline alignInline="center"><Spinner label="Loading promises" /></Inline>;

  const sorted = [...data.promises].sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9) || (a.promisedDate ?? '9').localeCompare(b.promisedDate ?? '9'));
  const active = sorted.filter((p) => p.state !== 'dismissed');
  const broken = active.filter((p) => p.state === 'broken').length;
  const atRisk = active.filter((p) => p.state === 'at_risk').length;

  return (
    <Stack space="space.200">
      {data.mode === 'rules' && (
        <SectionMessage appearance="information" title="Rules-only mode">
          <Text>AI extraction is off. Matches are shown as possible promises for you to confirm.</Text>
        </SectionMessage>
      )}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {note && <SectionMessage appearance="success"><Text>{note}</Text></SectionMessage>}
      {active.length === 0 ? (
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
              <Button appearance="subtle" isDisabled={busy} onClick={recheck}>Re-check now</Button>
              <Button appearance="subtle" isDisabled={busy} onClick={scan}>Rescan comments</Button>
            </ButtonGroup>
          </Inline>
          {active.map((p) => <PromiseCard key={p.id} p={p} onAct={act} onDraft={openDraft} busy={busy} />)}
        </>
      )}

      <ModalTransition>
        {draft && (
          <Modal onClose={() => setDraft(null)} width="large">
            <ModalHeader><ModalTitle>Update {draft.promise.customer ?? 'the customer'}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>Nexura drafted this from the evidence. Edit it as you like. It is posted only when you send it{draft.promise.sourceType === 'jsm_reply' ? ' as a public reply' : ''} on {draft.promise.sourceIssueKey}.</Text>
                <TextArea value={draft.body} onChange={(e) => setDraft({ ...draft, body: String(e.target.value ?? ''), unverified: [] })} resize="vertical" minimumRows={10} />
                {draft.unverified.length > 0 && (
                  <SectionMessage appearance="warning" title="Not backed by the evidence">
                    <Text>These dates or versions are not in the plan Nexura can see: {draft.unverified.join(', ')}. Check them before sending.</Text>
                  </SectionMessage>
                )}
                {draft.error && <SectionMessage appearance="error"><Text>{draft.error}</Text></SectionMessage>}
                <Checkbox
                  isChecked={draft.confirmed}
                  onChange={(e) => setDraft({ ...draft, confirmed: !!e.target.checked })}
                  label="I have reviewed this update and want to send it to the customer"
                />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setDraft(null)}>Cancel</Button>
              {draft.unverified.length > 0 ? (
                <Button appearance="warning" isDisabled={!draft.confirmed || draft.sending} onClick={() => send(true)}>Send anyway</Button>
              ) : (
                <Button appearance="primary" isDisabled={!draft.confirmed || draft.sending} onClick={() => send(false)}>{draft.sending ? 'Sending…' : 'Send update'}</Button>
              )}
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
