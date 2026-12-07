/** A containment task: the draft that does the work, and the person's approval. */
import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, ButtonGroup, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Strong, Text, xcss } from '@forge/react';
import { call, useLiveRefresh } from './ui';

interface Draft { to: string; channel: 'customer_reply' | 'internal'; subject: string; body: string[]; onApprove: string; state: 'preview' | 'pending' | 'sent'; by?: 'agent' | 'person'; approvedBy?: string; approvedAt?: string }
interface CrewTask { taskKey: string; complaintKey: string; title: string; kind: string; customer: string | null; lineStop: string | null; draft: Draft | null }

const card = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.150', backgroundColor: 'color.background.neutral.subtle' });

export function CrewTaskView({ issueKey, onResolved }: { issueKey: string; onResolved?: (isTask: boolean) => void }) {
  const [task, setTask] = useState<CrewTask | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    try { const t = (await call<{ task: CrewTask | null }>('crew.task', { issueKey })).task; setTask(t); onResolved?.(!!t); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); setTask(null); onResolved?.(false); }
  }, [issueKey, onResolved]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), (keys) => keys.includes(issueKey));

  const act = async (what: 'crew.draft' | 'crew.approve') => {
    setBusy(true); setMsg(null);
    try {
      const r = await call<{ sent?: string }>(what, { issueKey });
      setMsg({ ok: true, text: what === 'crew.approve' ? r.sent ?? 'Approved.' : 'Draft posted on this task for approval. Nothing has been sent.' });
      await load();
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  };

  if (task === undefined) return <Inline alignInline="center"><Spinner label="Loading" /></Inline>;
  if (!task) return null;
  const d = task.draft;
  const stateLozenge = !d ? null : d.state === 'sent' ? <Lozenge appearance="success" isBold>Approved and sent</Lozenge> : d.state === 'pending' ? <Lozenge appearance="moved" isBold>Waiting for approval</Lozenge> : <Lozenge appearance="default">Not drafted yet</Lozenge>;

  return (
    <Stack space="space.150">
      <Stack space="space.050">
        <Inline space="space.075" alignBlock="center" shouldWrap>
          <Lozenge appearance="removed" isBold>Containment task</Lozenge>
          {stateLozenge}
          {d?.by === 'agent' && <Lozenge appearance="new">Drafted by the Nexura agent</Lozenge>}
        </Inline>
        <Heading as="h4">{task.title}</Heading>
        <Text>For complaint {task.complaintKey}{task.customer ? ` (${task.customer})` : ''}.</Text>
        {task.lineStop && <Text size="small">{task.lineStop}</Text>}
      </Stack>

      {d && (
        <Box xcss={card}>
          <Stack space="space.075">
            <Text><Strong>To:</Strong> {d.to}{d.channel === 'customer_reply' ? ' (a reply on the complaint: the customer gets it by email)' : ''}</Text>
            <Text><Strong>Subject:</Strong> {d.subject}</Text>
            {d.body.map((b, i) => <Text key={i}>{b.startsWith('- ') ? `• ${b.slice(2)}` : b}</Text>)}
          </Stack>
        </Box>
      )}

      {d?.state === 'sent' && <Text size="small">Approved by {d.approvedBy}{d.approvedAt ? ` on ${d.approvedAt.slice(0, 16).replace('T', ' ')}` : ''}.</Text>}
      {d && d.state !== 'sent' && <Text size="small">On approval: {d.onApprove}</Text>}

      {d && d.state !== 'sent' && (
        <ButtonGroup>
          {d.state === 'pending' && <Button appearance="primary" isDisabled={busy} onClick={() => void act('crew.approve')}>{d.channel === 'customer_reply' ? 'Approve and send to the customer' : 'Approve and issue'}</Button>}
          {d.state === 'preview' && <Button appearance="primary" isDisabled={busy} onClick={() => void act('crew.draft')}>Put this draft up for approval</Button>}
          {d.state === 'pending' && <Button isDisabled={busy} onClick={() => void act('crew.draft')}>Redraft from the latest facts</Button>}
        </ButtonGroup>
      )}
      {d?.state === 'preview' && <Text size="small">Or assign this task to the Nexura Quality Agent: it drafts the message and asks you to approve it.</Text>}
      {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
    </Stack>
  );
}
