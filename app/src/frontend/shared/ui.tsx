/** UI building blocks shared by the issue panel and the Nexura page. */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Frame,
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
  Stack,
  Strong,
  Text,
  TextArea,
  User,
  xcss,
} from '@forge/react';
import { invoke, realtime } from '@forge/bridge';
import type { PromiseView } from '../../resolvers/view';

export type { PromiseView };
export const CHANNEL = 'nexura-ledger';

/** Typed resolver call. */
export async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  return (await invoke(name, payload)) as unknown as T;
}

export const ORDER: Record<string, number> = { broken: 0, at_risk: 1, needs_confirmation: 2, open: 3, kept: 4, resolved: 5, dismissed: 6 };
export const APPEARANCE: Record<string, 'removed' | 'moved' | 'new' | 'inprogress' | 'success' | 'default'> = {
  broken: 'removed', at_risk: 'moved', needs_confirmation: 'new', open: 'inprogress', kept: 'success', resolved: 'success', dismissed: 'default',
};
export const byUrgency = (a: PromiseView, b: PromiseView) =>
  (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9) || (a.promisedDate ?? '9').localeCompare(b.promisedDate ?? '9');

const card = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.150' });
const brokenCard = xcss({ borderColor: 'color.border.danger', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.150', backgroundColor: 'color.background.danger' });
const quoteBox = xcss({ borderLeftColor: 'color.border.brand', borderLeftStyle: 'solid', borderLeftWidth: 'border.width.selected', paddingLeft: 'space.100' });

export const fmtDate = (d: string | null) => {
  if (!d) return null;
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, day)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};
export const fmtWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const EVIDENCE_LABEL: Record<string, string> = {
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

/**
 * "Why did this break?": UI Kit modal embedding the Custom UI graph through <Frame>.
 * (The bridge Modal API is Custom-UI-only; Frame cannot carry context, so the selection is stored server-side.)
 */
export function GraphModal({ promise, onClose }: { promise: PromiseView | null; onClose: () => void }) {
  const [ready, setReady] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setReady(null);
    setError(null);
    if (!promise) return;
    call('graph.select', { promiseId: promise.id }).then(() => setReady(promise.id)).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [promise?.id]);
  return (
    <ModalTransition>
      {promise && (
        <Modal onClose={onClose} width="x-large">
          <ModalHeader><ModalTitle>{promise.state === 'broken' || promise.state === 'at_risk' ? 'Why did this break?' : 'What this promise depends on'}</ModalTitle></ModalHeader>
          <ModalBody>
            {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>
              : ready === promise.id ? <Frame resource="graph" height="560px" />
              : <Text>Tracing the dependency chain…</Text>}
          </ModalBody>
          <ModalFooter><Button appearance="subtle" onClick={onClose}>Close</Button></ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
}

export function PromiseCard({ p, onAct, onDraft, onWhy, busy, showSource = true }: {
  p: PromiseView;
  onAct: (id: string, a: string) => void;
  onDraft: (p: PromiseView) => void;
  onWhy: (p: PromiseView) => void;
  busy: boolean;
  showSource?: boolean;
}) {
  const due = p.promisedVersion ? `${p.promisedVersion}${p.promisedDate ? ` · ${fmtDate(p.promisedDate)}` : ''}` : fmtDate(p.promisedDate);
  // Evidence is shown only when it explains the CURRENT state; an on-track promise never shows a past break.
  const explains = p.state === 'broken' || p.state === 'at_risk' || p.state === 'kept';
  const latest = explains ? p.evidence[p.evidence.length - 1] : undefined;
  const lastTransition = p.history[p.history.length - 1];
  const recovered = p.state === 'open' && lastTransition && (lastTransition.from === 'broken' || lastTransition.from === 'at_risk') ? lastTransition : undefined;
  const actionable = p.state === 'broken' || p.state === 'at_risk';
  return (
    <Box xcss={p.state === 'broken' ? brokenCard : card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" spread="space-between">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={APPEARANCE[p.state] ?? 'default'} isBold={p.state === 'broken'}>{p.stateLabel}</Lozenge>
            {p.customer && <Text><Strong>{p.customer}</Strong></Text>}
            {p.role === 'asked_here' && <Lozenge appearance="new">Customer asked about this here</Lozenge>}
          </Inline>
          {due && <Text size="small">Promised: <Strong>{due}</Strong></Text>}
        </Inline>
        <Box xcss={quoteBox}>
          <Text>“{p.quote}”</Text>
        </Box>
        <Inline space="space.050" alignBlock="center" shouldWrap>
          <User accountId={p.madeBy} />
          <Text size="small">· {fmtWhen(p.madeAt)}</Text>
          {showSource && <Text size="small">· on</Text>}
          {showSource && (p.sourceUrl ? <Link href={p.sourceUrl}>{p.sourceIssueKey}</Link> : <Text size="small">{p.sourceIssueKey}</Text>)}
          {p.target.workItem && p.target.workItem !== p.sourceIssueKey && <Text size="small">· depends on {p.target.workItem}{p.target.epic ? ` (epic ${p.target.epic})` : ''}</Text>}
        </Inline>
        <Text size="small">{p.stateReason}</Text>
        {recovered && <Text size="small">Back on track since {fmtWhen(recovered.at)} (was {recovered.from === 'broken' ? 'broken' : 'at risk'}).</Text>}
        {latest && latest.type !== 'deadline_near' && (
          <Text size="small">
            <Strong>{EVIDENCE_LABEL[latest.type] ?? latest.type}</Strong>
            {latest.before || latest.after ? `: ${latest.before ?? '—'} → ${latest.after ?? '—'}` : ''} ({latest.ref}{latest.at ? `, ${fmtWhen(latest.at)}` : ''})
          </Text>
        )}
        <ButtonGroup>
          {p.isPossible && <Button appearance="primary" isDisabled={busy} onClick={() => onAct(p.id, 'confirm')}>Confirm promise</Button>}
          {p.isPossible && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'dismiss')}>Not a promise</Button>}
          {actionable && <Button appearance="primary" isDisabled={busy} onClick={() => onDraft(p)}>Draft customer update</Button>}
          {actionable && <Button appearance="default" isDisabled={busy} onClick={() => onWhy(p)}>Why?</Button>}
          {actionable && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'mark_resolved')}>Mark handled</Button>}
          {p.state === 'open' && <Button appearance="subtle" isDisabled={busy} onClick={() => onWhy(p)}>Show dependencies</Button>}
          {p.state === 'open' && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'dismiss')}>Not a promise</Button>}
          {(p.state === 'dismissed' || p.state === 'resolved') && <Button appearance="subtle" isDisabled={busy} onClick={() => onAct(p.id, 'reopen')}>Reopen</Button>}
        </ButtonGroup>
      </Stack>
    </Box>
  );
}

interface DraftState { body: string; confirmed: boolean; unverified: string[]; sending: boolean; error?: string }

/** Draft → human edit → explicit confirm → send. Nexura never sends on its own. */
export function DraftModal({ promise, onClose, onSent, replyOn }: { promise: PromiseView | null; onClose: () => void; onSent: (p: PromiseView) => void; replyOn?: string }) {
  const [d, setD] = useState<DraftState | null>(null);
  useEffect(() => {
    setD(null);
    if (!promise) return;
    call<{ body: string }>('promise.draft', { id: promise.id })
      .then((r) => setD({ body: r.body, confirmed: false, unverified: [], sending: false }))
      .catch((e) => setD({ body: '', confirmed: false, unverified: [], sending: false, error: String(e) }));
  }, [promise?.id]);

  const send = async (acknowledgeUnverified: boolean) => {
    if (!promise || !d) return;
    setD({ ...d, sending: true, error: undefined });
    try {
      const r = await call<{ sent: boolean; unverified?: string[] }>('promise.send', { id: promise.id, body: d.body, confirmed: d.confirmed, acknowledgeUnverified, ...(replyOn && promise.role === 'asked_here' ? { replyOn } : {}) });
      if (!r.sent) { setD({ ...d, sending: false, unverified: r.unverified ?? [] }); return; }
      onSent(promise);
    } catch (e) {
      setD({ ...d, sending: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <ModalTransition>
      {promise && (
        <Modal onClose={onClose} width="large">
          <ModalHeader><ModalTitle>Update {promise.customer ?? 'the customer'}</ModalTitle></ModalHeader>
          <ModalBody>
            {!d ? <Text>Drafting from the evidence…</Text> : (
              <Stack space="space.150">
                <Text>Nexura drafted this from the evidence. Edit it as you like. It is posted only when you send it, as a public reply on {replyOn && promise.role === 'asked_here' ? `${replyOn} (the customer's own request, so it reaches them by email)` : promise.sourceIssueKey}.</Text>
                <TextArea value={d.body} onChange={(e) => setD({ ...d, body: String(e.target.value ?? ''), unverified: [] })} resize="vertical" minimumRows={10} />
                {d.unverified.length > 0 && (
                  <SectionMessage appearance="warning" title="Not backed by the evidence">
                    <Text>These dates or versions are not in the plan Nexura can see: {d.unverified.join(', ')}. Check them before sending.</Text>
                  </SectionMessage>
                )}
                {d.error && <SectionMessage appearance="error"><Text>{d.error}</Text></SectionMessage>}
                <Checkbox isChecked={d.confirmed} onChange={(e) => setD({ ...d, confirmed: !!e.target.checked })} label="I have reviewed this update and want to send it to the customer" />
              </Stack>
            )}
          </ModalBody>
          <ModalFooter>
            <Button appearance="subtle" onClick={onClose}>Cancel</Button>
            {d && d.unverified.length > 0 ? (
              <Button appearance="warning" isDisabled={!d.confirmed || d.sending} onClick={() => send(true)}>Send anyway</Button>
            ) : (
              <Button appearance="primary" isDisabled={!d || !d.confirmed || d.sending} onClick={() => send(false)}>{d?.sending ? 'Sending…' : 'Send update'}</Button>
            )}
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
}

/** Live refresh: Realtime push plus a light activity poll as fallback. */
export function useLiveRefresh(load: () => void, latest: React.MutableRefObject<number>, relevant: (issueKeys: string[]) => boolean = () => true) {
  const loadRef = useRef(load);
  loadRef.current = load;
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
        const r = await call<{ latest: number }>('activity.since', { id: latest.current });
        if (r.latest > latest.current) loadRef.current();
      } catch { /* ignore */ }
    }, 15000);
    return () => { clearInterval(t); sub?.unsubscribe(); };
  }, []);
}
