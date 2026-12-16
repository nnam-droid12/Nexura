/** Home page: the Escapes tab and the quality demo card. */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Text,
  xcss,
} from '@forge/react';
import { call, useLiveRefresh } from '../shared/ui';
import { EscapeView, Tile, type EscapeViewModel } from '../shared/escape';

interface Row {
  issueKey: string; customer: string; plant: string; partNo: string; partName: string; defect: string; qty: number | null; lots: string[]; stage: string; tasks: number;
  next: { label: string; state: string; due: string; remaining: string; ms: number } | null; reportedAt: string;
}
const STATE: Record<string, 'removed' | 'moved' | 'inprogress' | 'success' | 'default'> = { overdue: 'removed', due_soon: 'moved', open: 'inprogress', met: 'success', met_late: 'default' };
const STAGE: Record<string, string> = { new: 'New', needs_info: 'Needs info', containing: 'Containing', contained: 'Contained', interim_sent: 'Interim 8D sent', closed: 'Closed' };

export function Escapes() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [register, setRegister] = useState<{ parts: number; lots: number; shipments: number; customers: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<EscapeViewModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await call<{ rows: Row[]; register: { parts: number; lots: number; shipments: number; customers: number } }>('escapes.list');
      setRows(r.rows); setRegister(r.register);
      if (open) setDetail((await call<{ escape: EscapeViewModel | null }>('escape.get', { issueKey: open })).escape);
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [open]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load());

  const milestone = async (m: 'containment' | 'interim' | 'final') => {
    if (!open) return;
    setBusy(true);
    try { await call('escape.milestone', { issueKey: open, milestone: m }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  if (error && !rows) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!rows) return <Spinner label="Loading escapes" />;

  if (open) {
    return (
      <Stack space="space.200">
        <Inline space="space.100" alignBlock="center">
          <Button appearance="subtle" onClick={() => { setOpen(null); setDetail(null); }}>← All escapes</Button>
          <Link href={`/browse/${open}`} openNewTab>Open {open}</Link>
        </Inline>
        {detail ? <EscapeView e={detail} busy={busy} onMilestone={milestone} /> : <Spinner label="Loading escape" />}
      </Stack>
    );
  }

  const active = rows.filter((r) => r.stage !== 'closed');
  const overdue = active.filter((r) => r.next?.state === 'overdue').length;
  const soon = active.filter((r) => r.next?.state === 'due_soon').length;

  return (
    <Stack space="space.200">
      <Text>Customer quality complaints, the clocks their requirements start, and the containment Nexura scoped from the traceability register. Most urgent first.</Text>
      <Inline space="space.100" shouldWrap>
        <Tile label="Open escapes" value={active.length} />
        <Tile label="Clocks overdue" value={overdue} danger={overdue > 0} />
        <Tile label="Clocks due soon" value={soon} />
        {register && <Tile label="Lots in register" value={register.lots} />}
      </Inline>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {rows.length === 0 ? (
        <EmptyState header="No quality escapes yet" description="When a customer emails your quality service project about bad parts, Nexura reads the part and lot numbers, scopes containment and starts the customer's clocks here. Try it: Settings → Quality demo." />
      ) : (
        <DynamicTable
          head={{ cells: [{ key: 'k', content: 'Request' }, { key: 'c', content: 'Customer' }, { key: 'p', content: 'Part / defect' }, { key: 's', content: 'Stage' }, { key: 'n', content: 'Next clock' }] }}
          rows={rows.map((r) => ({ key: r.issueKey, cells: [
            { key: 'k', content: <Button appearance="subtle" spacing="compact" onClick={() => setOpen(r.issueKey)}>{r.issueKey}</Button> },
            { key: 'c', content: `${r.customer}${r.plant ? ` · ${r.plant}` : ''}` },
            { key: 'p', content: `${r.partNo} ${r.partName} · ${r.defect}${r.qty !== null ? ` · ${r.qty} pcs` : ''}` },
            { key: 's', content: <Lozenge>{STAGE[r.stage] ?? r.stage}</Lozenge> },
            { key: 'n', content: r.next ? <Inline space="space.075" alignBlock="center"><Lozenge appearance={STATE[r.next.state] ?? 'default'}>{r.next.remaining}</Lozenge><Text size="small">{r.next.label}, due {r.next.due}</Text></Inline> : <Text>All met</Text> },
          ] }))}
        />
      )}
    </Stack>
  );
}

type Opt = { label: string; value: string };
interface QDemoState { loadedAt: string; serviceProject: string; counts: Record<string, number>; assets?: { objects: number; schemaKey: string; schemaUrlPath: string; problems: string[] } | { error: string }; sampleKey?: string }

export function QualityDemoCard() {
  const [state, setState] = useState<QDemoState | null | undefined>(undefined);
  const [phases, setPhases] = useState<string[]>([]);
  const [projects, setProjects] = useState<Opt[] | null>(null);
  const [project, setProject] = useState<Opt | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { void call<{ state: QDemoState | null; phases: string[] }>('qdemo.status').then((r) => { setState(r.state); setPhases(r.phases); }); }, []);
  useEffect(() => {
    if (state === null && !projects) void call<{ projects: { key: string; name: string }[] }>('qdemo.projects').then((r) => setProjects(r.projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key })))).catch((e) => setMsg({ ok: false, text: String(e) }));
  }, [state]);

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label); setMsg(null);
    try { setMsg({ ok: true, text: await fn() }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(null); }
  };
  const publish = () => run('assets', async () => {
    let total = 0;
    const problems: string[] = [];
    for (const ph of phases) {
      setBusy(`assets:${ph}`);
      const r = await call<{ objects: number; log: string[] }>('qdemo.publish', { phase: ph });
      total += r.objects;
      problems.push(...r.log.filter((l) => /failed|Could not/.test(l)));
    }
    const s = await call<{ state: QDemoState | null }>('qdemo.status');
    setState(s.state);
    return problems.length ? `Published ${total} objects to Assets, with ${problems.length} problems: ${problems.slice(0, 3).join(' | ')}` : `Published ${total} linked objects to Assets (schema Nexura Quality, NXQ).`;
  });

  if (state === undefined) return <Spinner label="Loading demo status" />;
  const assets = state?.assets;
  return (
    <Stack space="space.150">
      <Heading as="h4">Quality demo: Kelbrook Pressings</Heading>
      {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
      {!state ? (
        <Stack space="space.100">
          <Text>Loads a fictional metal-stamping supplier, Kelbrook Pressings Ltd, with its customers Halden Motor Works and Arkvale Trucks: parts with customer part numbers, production lots with their steel coils, press lines, shipments, stock, customer requirements (CSR) and earlier escapes. Then email a complaint to the service project and watch Nexura scope it.</Text>
          <Inline space="space.150" alignBlock="end" shouldWrap>
            <Box xcss={xcss({ minWidth: '300px' })}>
              <Label labelFor="q-project">Service project where customer complaints arrive</Label>
              <Select id="q-project" options={projects ?? []} value={project} onChange={(v: Opt) => setProject(v)} placeholder={projects ? 'Choose…' : 'Loading…'} />
            </Box>
            <Button appearance="primary" isDisabled={!project || !!busy} onClick={() => run('load', async () => {
              const r = await call<{ state: QDemoState }>('qdemo.load', { serviceProject: project!.value });
              setState(r.state);
              return `Register loaded: ${r.state.counts.part ?? 0} parts, ${r.state.counts.lot ?? 0} lots, ${r.state.counts.shipment ?? 0} shipments. ${r.state.serviceProject} is now watched for complaints. Next: create the sample complaint.`;
            })}>{busy === 'load' ? 'Loading…' : 'Load the Kelbrook world'}</Button>
          </Inline>
        </Stack>
      ) : (
        <Stack space="space.100">
          <Text>Loaded {new Date(state.loadedAt).toLocaleString()} · complaints watched in <Strong>{state.serviceProject}</Strong> · register: {state.counts.part ?? 0} parts, {state.counts.lot ?? 0} lots, {state.counts.shipment ?? 0} shipments, {state.counts.customer ?? 0} customers.</Text>
          {Date.now() - Date.parse(state.loadedAt) > 12 * 3_600_000 && <SectionMessage appearance="warning"><Text>The demo's trucks and lots are dated from when it was loaded. Press "Refresh demo dates" before you email a complaint, or the line-stop countdown will use trucks that have already arrived.</Text></SectionMessage>}
          {assets && 'objects' in assets && <Text>Assets: <Strong>{assets.objects}</Strong> objects in schema {assets.schemaKey}. <Link href={assets.schemaUrlPath} openNewTab>Open in Assets</Link>{assets.problems.length ? ` · ${assets.problems.length} problems: ${assets.problems.slice(0, 2).join(' | ')}` : ''}</Text>}
          {assets && 'error' in assets && <SectionMessage appearance="warning"><Text>Assets: {assets.error}</Text></SectionMessage>}
          <Text>To run the story: send the complaint below by email to the service project's email address (or use the button). Within seconds Nexura posts the escape brief, creates containment tasks and starts Halden's clocks.</Text>
          <Box xcss={xcss({ backgroundColor: 'color.background.neutral', padding: 'space.100', borderRadius: 'radius.small' })}>
            <Text><Strong>Subject:</Strong> URGENT: cracked rear seat brackets HM-55102-A, Sunderland Assembly</Text>
            <Text>This morning at Sunderland Assembly our operators found 40 cracked brackets on part HM-55102-A during seat installation. The label on the affected boxes shows lot L2611. The cracks are at the bend radius next to the mounting hole. We have quarantined the boxes. That leaves us about one shift of good stock of this bracket, and our line uses 1,200 per day. This is a safety-related part. We need containment confirmed within 24 hours, otherwise we will move you to controlled shipping.</Text>
          </Box>
          <ButtonGroup>
            <Button appearance="primary" isDisabled={!!busy} onClick={() => run('sample', async () => { const r = await call<{ key: string }>('qdemo.sample'); setState({ ...state, sampleKey: r.key }); return `Created ${r.key}. Open it and expand Nexura Quality on the right: the analysis appears within a minute.`; })}>Create the sample complaint</Button>
            <Button isDisabled={!!busy || !phases.length} onClick={publish}>{busy?.startsWith('assets') ? `Publishing ${busy.split(':')[1] ?? ''}…` : 'Publish register to Assets (optional)'}</Button>
            <Button isDisabled={!!busy} onClick={() => run('refresh', async () => { const r = await call<{ state: QDemoState }>('qdemo.refresh'); setState(r.state); return 'Demo dates refreshed: lots, trucks and stock are now dated from this moment. New complaints use them; earlier ones keep their own clocks.'; })}>Refresh demo dates</Button>
            <Button appearance="subtle" isDisabled={!!busy} onClick={() => run('remove', async () => { const r = await call<{ escapes: number }>('qdemo.remove'); setState(null); return `Removed the demo register and ${r.escapes} demo escapes. Assets objects and Jira requests are left in place.`; })}>Remove demo register</Button>
          </ButtonGroup>
          {state.sampleKey && <Text>Sample complaint: <Link href={`/browse/${state.sampleKey}`} openNewTab>{state.sampleKey}</Link></Text>}
        </Stack>
      )}
    </Stack>
  );
}
