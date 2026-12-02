import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Badge,
  DonutChart,
  HorizontalBarChart,
  StackBarChart,
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Lozenge,
  RadioGroup,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Toggle,
  useProductContext,
  xcss,
} from '@forge/react';
import { view } from '@forge/bridge';
import { Escapes, QualityDemoCard } from './quality';
import { byUrgency, call, DraftModal, fmtWhen, GraphModal, PromiseCard, useLiveRefresh, type PromiseView } from '../shared/ui';

interface Customer { name: string; total: number; broken: number; atRisk: number }
interface Activity { id: number; at: string; kind: string; promise_id: string | null; issue_key: string | null; actor: string | null; summary: string | null }
interface Stats { comments: number; screenedOut: number; extracted: number; promises: number; inputTokens: number; outputTokens: number }
type Notes = { recorded: boolean; breaks: boolean; pmComments: boolean; coach: boolean; askMissing: boolean; brief: boolean };
interface Settings { watchedProjects: string[]; atRiskDays: number; timeZone: string; aiMode: 'llm' | 'rules'; model: string; excludedAuthors: string[]; notes: Notes }
const NOTE_LABELS: [keyof Notes, string][] = [
  ['recorded', 'Internal note when a promise is recorded on a support ticket'],
  ['breaks', 'Internal note with recommended actions when a promise breaks, is at risk, or recovers'],
  ['pmComments', 'Comment on the epic or work item whose change broke customer promises'],
  ['coach', 'Heads-up to the agent when a new promise already conflicts with the plan'],
  ['askMissing', 'Ask the promise maker for a missing date or work item'],
  ['brief', 'Promise brief when a customer asks about a commitment (emailed request or customer comment)'],
];
type Opt = { label: string; value: string };

const tile = xcss({ padding: 'space.150', borderRadius: 'radius.medium', borderStyle: 'solid', borderWidth: 'border.width', borderColor: 'color.border', minWidth: '140px' });
const tileDanger = xcss({ padding: 'space.150', borderRadius: 'radius.medium', borderStyle: 'solid', borderWidth: 'border.width', borderColor: 'color.border.danger', backgroundColor: 'color.background.danger', minWidth: '140px' });

const STATE_OPTS: Opt[] = [
  { label: 'Broken', value: 'broken' },
  { label: 'At risk', value: 'at_risk' },
  { label: 'Possible promise', value: 'needs_confirmation' },
  { label: 'On track', value: 'open' },
  { label: 'Kept', value: 'kept' },
  { label: 'Customer updated', value: 'resolved' },
];
const DUE_OPTS: Opt[] = [
  { label: 'Any time', value: '' },
  { label: 'Due in 7 days', value: '7' },
  { label: 'Due in 30 days', value: '30' },
  { label: 'Due in 90 days', value: '90' },
];
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function Tile({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <Box xcss={danger && value > 0 ? tileDanger : tile}>
      <Stack space="space.050">
        <Text size="small">{label}</Text>
        <Heading as="h2">{String(value)}</Heading>
      </Stack>
    </Box>
  );
}

// ---------------- Inbox ----------------

function Inbox({ accountId }: { accountId?: string }) {
  const [rows, setRows] = useState<PromiseView[] | null>(null);
  const [all, setAll] = useState<PromiseView[]>([]);
  const [customers, setCustomers] = useState<Opt[]>([]);
  const [states, setStates] = useState<Opt[]>(STATE_OPTS.slice(0, 3));
  const [customer, setCustomer] = useState<Opt | null>(null);
  const [due, setDue] = useState<Opt>(DUE_OPTS[0]!);
  const [mine, setMine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState<PromiseView | null>(null);
  const [why, setWhy] = useState<PromiseView | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    try {
      const filter = {
        states: states.map((s) => s.value),
        ...(customer ? { customer: customer.value } : {}),
        ...(mine && accountId ? { owner: accountId } : {}),
        ...(due.value ? { dueBefore: plusDays(Number(due.value)) } : {}),
      };
      const [r, everything, c] = await Promise.all([
        call<{ promises: PromiseView[]; latestActivity: number }>('inbox.list', filter),
        call<{ promises: PromiseView[] }>('inbox.list', { states: ['broken', 'at_risk', 'needs_confirmation', 'open'], limit: 300 }),
        call<{ customers: Customer[] }>('customers.list'),
      ]);
      latest.current = r.latestActivity;
      setRows(r.promises);
      setAll(everything.promises);
      setCustomers(c.customers.map((x) => ({ label: x.name, value: x.name })));
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [states, customer, due, mine, accountId]);

  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), latest);

  const act = async (id: string, action: string) => {
    setBusy(true);
    try { await call('promise.act', { id, action }); await load(); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };

  const count = (s: string) => all.filter((p) => p.state === s).length;
  const brokenCustomers = new Set(all.filter((p) => p.state === 'broken').map((p) => p.customer).filter(Boolean)).size;

  return (
    <Stack space="space.200">
      <Inline space="space.150" shouldWrap>
        <Tile label="Broken" value={count('broken')} danger />
        <Tile label="At risk" value={count('at_risk')} danger />
        <Tile label="Possible promises" value={count('needs_confirmation')} />
        <Tile label="On track" value={count('open')} />
        <Tile label="Customers affected" value={brokenCustomers} danger />
      </Inline>
      <Inline space="space.150" alignBlock="end" shouldWrap>
        <Box xcss={xcss({ minWidth: '320px' })}>
          <Label labelFor="states">State</Label>
          <Select id="states" isMulti options={STATE_OPTS} value={states} onChange={(v: Opt[]) => setStates(v ?? [])} />
        </Box>
        <Box xcss={xcss({ minWidth: '220px' })}>
          <Label labelFor="customer">Customer</Label>
          <Select id="customer" isClearable options={customers} value={customer} placeholder="All customers" onChange={(v: Opt | null) => setCustomer(v)} />
        </Box>
        <Box xcss={xcss({ minWidth: '180px' })}>
          <Label labelFor="due">Due</Label>
          <Select id="due" options={DUE_OPTS} value={due} onChange={(v: Opt) => setDue(v ?? DUE_OPTS[0]!)} />
        </Box>
        <Inline space="space.050" alignBlock="center">
          <Toggle id="mine" isChecked={mine} onChange={() => setMine(!mine)} />
          <Label labelFor="mine">Only my promises</Label>
        </Inline>
      </Inline>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {note && <SectionMessage appearance="success"><Text>{note}</Text></SectionMessage>}
      {!rows ? <Spinner label="Loading" /> : rows.length === 0 ? (
        <EmptyState header="Nothing needs you right now" description="No promises match these filters. Broken and at-risk promises appear here the moment the plan behind them changes." />
      ) : (
        <Stack space="space.150">
          {[...rows].sort(byUrgency).map((p) => <PromiseCard key={p.id} p={p} onAct={act} onDraft={setDrafting} onWhy={setWhy} busy={busy} />)}
        </Stack>
      )}
      <GraphModal promise={why} onClose={() => setWhy(null)} />
      <DraftModal
        promise={drafting}
        onClose={() => setDrafting(null)}
        onSent={(p) => { setDrafting(null); setNote(`Update posted to ${p.sourceIssueKey}${p.customer ? ` for ${p.customer}` : ''}.`); void load(); }}
      />
    </Stack>
  );
}

// ---------------- Customers ----------------

function Customers() {
  const [list, setList] = useState<Customer[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [ledger, setLedger] = useState<PromiseView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState<PromiseView | null>(null);
  const [why, setWhy] = useState<PromiseView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    try {
      setList((await call<{ customers: Customer[] }>('customers.list')).customers);
      if (selected) setLedger((await call<{ promises: PromiseView[] }>('customer.ledger', { customer: selected })).promises);
    } catch (e) { setError(String(e)); }
  }, [selected]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), latest);

  const act = async (id: string, action: string) => {
    setBusy(true);
    try { await call('promise.act', { id, action }); await load(); } finally { setBusy(false); }
  };

  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!list) return <Spinner label="Loading customers" />;
  if (list.length === 0) return <EmptyState header="No customers yet" description="Promises made on Jira Service Management requests are grouped by the customer's organization." />;

  if (selected) {
    const sorted = [...(ledger ?? [])].sort((a, b) => b.madeAt.localeCompare(a.madeAt));
    return (
      <Stack space="space.200">
        <Inline space="space.100" alignBlock="center">
          <Button appearance="subtle" onClick={() => { setSelected(null); setLedger(null); }}>← All customers</Button>
          <Heading as="h3">{selected}</Heading>
        </Inline>
        <Text>Everything we have told {selected}, newest first. Use this before a call.</Text>
        {!ledger ? <Spinner /> : sorted.filter((p) => p.state !== 'dismissed').map((p) => (
          <Stack key={p.id} space="space.050">
            <PromiseCard p={p} onAct={act} onDraft={setDrafting} onWhy={setWhy} busy={busy} />
            <Box xcss={xcss({ paddingLeft: 'space.200' })}>
              {p.history.map((h, i) => (
                <Text key={i} size="small">{fmtWhen(h.at)} · {h.from ? `${h.from.replace('_', ' ')} → ` : ''}{h.to.replace('_', ' ')} · {h.reason}</Text>
              ))}
            </Box>
          </Stack>
        ))}
        <GraphModal promise={why} onClose={() => setWhy(null)} />
        <DraftModal promise={drafting} onClose={() => setDrafting(null)} onSent={() => { setDrafting(null); void load(); }} />
      </Stack>
    );
  }

  return (
    <DynamicTable
      caption="Customers with promises"
      head={{ cells: [{ key: 'name', content: 'Customer' }, { key: 'broken', content: 'Broken' }, { key: 'risk', content: 'At risk' }, { key: 'total', content: 'Promises' }, { key: 'open', content: '' }] }}
      rows={list.map((c) => ({
        key: c.name,
        cells: [
          { key: 'name', content: <Strong>{c.name}</Strong> },
          { key: 'broken', content: c.broken ? <Lozenge appearance="removed" isBold>{String(c.broken)}</Lozenge> : <Text>0</Text> },
          { key: 'risk', content: c.atRisk ? <Lozenge appearance="moved">{String(c.atRisk)}</Lozenge> : <Text>0</Text> },
          { key: 'total', content: <Badge>{c.total}</Badge> },
          { key: 'open', content: <Button appearance="subtle" onClick={() => setSelected(c.name)}>Open ledger</Button> },
        ],
      }))}
    />
  );
}


// ---------------- Insights ----------------

interface Group { name: string; total: number; broken: number; atRisk: number; kept: number; customerUpdated: number }
interface StatsResult { summary: string; groups: Group[]; totalsByState: Record<string, number>; medianMinutesFromBreakToCustomerUpdate: number | null }
interface InsightsData { byCustomer: StatsResult; byEpic: StatsResult; pipeline: Stats }

const STATE_COLORS = [
  { key: 'Broken', value: '#C9372C' },
  { key: 'At risk', value: '#E2B203' },
  { key: 'On track', value: '#1D7AFC' },
  { key: 'Customer updated', value: '#22A06B' },
  { key: 'Kept', value: '#6A9A23' },
  { key: 'Possible promise', value: '#8270DB' },
  { key: 'Not a promise', value: '#8590A2' },
];

function Insights() {
  const [d, setD] = useState<InsightsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    try { setD(await call<InsightsData>('insights.get')); setError(null); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), latest);
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!d) return <Spinner label="Loading insights" />;
  const totals = d.byCustomer.totalsByState;
  const all = Object.values(totals).reduce((a, b) => a + b, 0);
  if (!all) return <EmptyState header="No promises yet" description="Insights appear once Nexura has recorded promises." />;
  const kept = totals['Kept'] ?? 0;
  const broken = totals['Broken'] ?? 0;
  const updated = totals['Customer updated'] ?? 0;
  const median = d.byCustomer.medianMinutesFromBreakToCustomerUpdate;
  const stack: [string, number, string][] = [];
  for (const g of d.byCustomer.groups) {
    const onTrack = Math.max(0, g.total - g.broken - g.atRisk - g.kept - g.customerUpdated);
    stack.push([g.name, g.broken, 'Broken'], [g.name, g.atRisk, 'At risk'], [g.name, onTrack, 'On track'], [g.name, g.customerUpdated, 'Customer updated'], [g.name, g.kept, 'Kept']);
  }
  const donut = Object.entries(totals).filter(([, v]) => v > 0).map(([k, v]) => [k, k, v] as [string, string, number]);
  const epics = d.byEpic.groups.filter((g) => g.name !== 'Unknown' && g.broken > 0).slice(0, 8).map((g) => [g.name, g.broken] as [string, number]);
  const screened = d.pipeline.comments ? Math.round((d.pipeline.screenedOut / d.pipeline.comments) * 100) : 0;
  return (
    <Stack space="space.300">
      <Inline space="space.150" shouldWrap>
        <Tile label="Promises tracked" value={all} />
        <Tile label="Broken now" value={broken} danger />
        <Tile label="Customers updated after a break" value={updated} />
        <Tile label="Median minutes, break → customer update" value={median ?? 0} />
        <Tile label="Comments screened out without AI (%)" value={screened} />
      </Inline>
      <Text size="small">{d.byCustomer.summary}{kept ? ` ${kept} kept on time.` : ''}</Text>
      <StackBarChart title="Promises by customer" subtitle="Broken first: who needs an honest update" data={stack} xAccessor={0} yAccessor={1} colorAccessor={2} colorPalette={STATE_COLORS} height={320} />
      <Inline space="space.300" shouldWrap>
        <Box xcss={xcss({ minWidth: '360px' })}>
          <DonutChart title="All promises by state" data={donut} colorAccessor={0} labelAccessor={1} valueAccessor={2} colorPalette={STATE_COLORS} innerRadius={60} outerRadius={110} height={300} />
        </Box>
        <Box xcss={xcss({ minWidth: '420px' })}>
          {epics.length
            ? <HorizontalBarChart title="Work that broke the most promises" subtitle="Epics whose plan changes broke customer promises" data={epics} xAccessor={0} yAccessor={1} height={300} />
            : <EmptyState header="No epic has broken a promise" description="When a plan change breaks promises, the epic responsible shows up here." />}
        </Box>
      </Inline>
    </Stack>
  );
}

// ---------------- Activity ----------------

function ActivityFeed() {
  const [items, setItems] = useState<Activity[] | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const r = await call<{ items: Activity[]; latest: number }>('activity.since', { id: 0 });
    latest.current = r.latest;
    setItems(r.items);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), latest);
  if (!items) return <Spinner label="Loading activity" />;
  if (items.length === 0) return <EmptyState header="No activity yet" description="Recorded promises, plan changes and customer updates appear here as they happen." />;
  const tone = (k: string) => (k === 'state_broken' ? 'removed' : k === 'state_at_risk' ? 'moved' : k === 'customer_updated' || k === 'state_kept' ? 'success' : k.startsWith('state_open') ? 'inprogress' : 'default');
  const label = (k: string) => ({ promise_recorded: 'Recorded', state_broken: 'Broken', state_at_risk: 'At risk', state_open: 'On track', state_kept: 'Kept', customer_updated: 'Customer updated', user_confirm: 'Confirmed', user_dismiss: 'Dismissed', user_mark_resolved: 'Handled', user_reopen: 'Reopened' } as Record<string, string>)[k] ?? k;
  return (
    <Stack space="space.100">
      {items.map((a) => (
        <Inline key={a.id} space="space.100" alignBlock="start">
          <Box xcss={xcss({ minWidth: '120px' })}><Text size="small">{fmtWhen(a.at)}</Text></Box>
          <Lozenge appearance={tone(a.kind) as 'default'}>{label(a.kind)}</Lozenge>
          <Text>{a.summary ?? ''}</Text>
        </Inline>
      ))}
    </Stack>
  );
}


// ---------------- Demo scenario ----------------

interface DemoState { supportProject: string; productProject: string; epicKey: string; workKeys: string[]; requestKeys: string[]; quarterLabel: string; dueOnTrack: string; dueSlipped: string }
type ProjectOpt = { key: string; name: string };

function DemoCard() {
  const [state, setState] = useState<DemoState | null | undefined>(undefined);
  const [projects, setProjects] = useState<{ support: ProjectOpt[]; product: ProjectOpt[] } | null>(null);
  const [support, setSupport] = useState<Opt | null>(null);
  const [product, setProduct] = useState<Opt | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { void call<{ state: DemoState | null }>('demo.status').then((r) => setState(r.state)); }, []);
  useEffect(() => {
    if (state === null && !projects) void call<{ support: ProjectOpt[]; product: ProjectOpt[] }>('demo.projects').then(setProjects).catch((e) => setMsg({ ok: false, text: String(e) }));
  }, [state]);
  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label); setMsg(null);
    try { setMsg({ ok: true, text: await fn() }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(null); }
  };
  const opt = (p: ProjectOpt): Opt => ({ label: `${p.name} (${p.key})`, value: p.key });
  if (state === undefined) return <Spinner label="Loading demo status" />;
  return (
    <Stack space="space.150">
      <Heading as="h4">Demo scenario</Heading>
      {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
      {!state ? (
        <Stack space="space.100">
          <Text>See Nexura work in two minutes on your own site. Nexura creates an epic with three work items, three customer requests (Northwind Logistics, Acme Health, Brightline Retail) and replies to them as you, each promising {'"'}next quarter{'"'}. Everything is labelled nexura-demo and can be removed in one click.</Text>
          <Inline space="space.150" alignBlock="end" shouldWrap>
            <Box xcss={xcss({ minWidth: '260px' })}>
              <Label labelFor="demo-support">Service project (customer requests)</Label>
              <Select id="demo-support" options={(projects?.support ?? []).map(opt)} value={support} onChange={(v: Opt) => setSupport(v)} placeholder={projects ? 'Choose…' : 'Loading…'} />
            </Box>
            <Box xcss={xcss({ minWidth: '260px' })}>
              <Label labelFor="demo-product">Software project (product work)</Label>
              <Select id="demo-product" options={(projects?.product ?? []).map(opt)} value={product} onChange={(v: Opt) => setProduct(v)} placeholder={projects ? 'Choose…' : 'Loading…'} />
            </Box>
            <Button appearance="primary" isDisabled={!support || !product || !!busy} onClick={() => run('load', async () => {
              const r = await call<{ state: DemoState }>('demo.load', { supportProject: support!.value, productProject: product!.value });
              setState(r.state);
              return `Demo created: epic ${r.state.epicKey}, requests ${r.state.requestKeys.join(', ')}. Nexura is recording the three promises now; they appear in the Inbox within seconds.`;
            })}>{busy === 'load' ? 'Creating…' : 'Load the demo scenario'}</Button>
          </Inline>
        </Stack>
      ) : (
        <Stack space="space.100">
          <Text>Demo loaded: epic <Strong>{state.epicKey}</Strong> (due {state.dueOnTrack}, inside {state.quarterLabel}), work {state.workKeys.join(', ')}, customer requests {state.requestKeys.join(', ')}.</Text>
          <Text>Play the product manager: move the epic past the quarter and watch the Inbox, the support tickets and the epic.</Text>
          <ButtonGroup>
            <Button appearance="warning" isDisabled={!!busy} onClick={() => run('break', async () => { await call('demo.simulate', { direction: 'break' }); return `${state.epicKey} moved to ${state.dueSlipped}. Within seconds: 3 broken promises in the Inbox, internal notes on each request, and an impact comment on the epic.`; })}>Simulate the PM moving the epic</Button>
            <Button isDisabled={!!busy} onClick={() => run('restore', async () => { await call('demo.simulate', { direction: 'restore' }); return `${state.epicKey} moved back to ${state.dueOnTrack}. The promises go back on track.`; })}>Restore the plan</Button>
            <Button appearance="subtle" isDisabled={!!busy} onClick={() => run('remove', async () => { const r = await call<{ removed: number }>('demo.remove'); setState(null); return `Removed ${r.removed} demo issues and their promises.`; })}>Remove demo data</Button>
          </ButtonGroup>
        </Stack>
      )}
    </Stack>
  );
}

function AssetsCheckCard() {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<string | null>(null);
  const run = async (tryWrite: boolean) => {
    setBusy(true); setOut(null);
    try { setOut(JSON.stringify(await call<Record<string, unknown>>('assets.probe', { tryWrite }), null, 2)); }
    catch (e) { setOut(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Stack space="space.100">
      <Heading as="h4">Assets check</Heading>
      <Text>Checks what Nexura can do with Jira Service Management Assets on this site, as the app and as you. The write test creates a temporary schema and deletes it straight away.</Text>
      <ButtonGroup>
        <Button isDisabled={busy} onClick={() => run(false)}>{busy ? 'Checking…' : 'Check Assets access'}</Button>
        <Button appearance="subtle" isDisabled={busy} onClick={() => run(true)}>Check, including a write test</Button>
      </ButtonGroup>
      {out && <Box xcss={xcss({ backgroundColor: 'color.background.neutral', padding: 'space.100', borderRadius: 'radius.small' })}><Text>{out}</Text></Box>}
    </Stack>
  );
}

// ---------------- Settings ----------------

function SettingsTab() {
  const [s, setS] = useState<Settings | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [projects, setProjects] = useState('');
  const [purge, setPurge] = useState('');
  useEffect(() => {
    void call<Settings>('settings.get').then((x) => { setS(x); setProjects(x.watchedProjects.join(', ')); });
    void call<Stats>('stats.get').then(setStats);
  }, []);
  if (!s) return <Spinner label="Loading settings" />;
  const save = async () => {
    try {
      const saved = await call<Settings>('settings.save', { ...s, watchedProjects: projects.split(',').map((x) => x.trim()).filter(Boolean) });
      setS(saved);
      setMsg({ ok: true, text: 'Settings saved.' });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
  };
  const doPurge = async () => {
    try { await call('admin.purge', { confirm: purge }); setMsg({ ok: true, text: 'All Nexura data deleted.' }); setPurge(''); } catch (e) { setMsg({ ok: false, text: String(e) }); }
  };
  const screened = stats && stats.comments ? Math.round((stats.screenedOut / stats.comments) * 100) : 0;
  const cost = stats ? (stats.inputTokens * 0.5 + stats.outputTokens * 2.5) / 1_000_000 : 0;
  return (
    <Stack space="space.300">
      <QualityDemoCard />
      <DemoCard />
      <AssetsCheckCard />
      {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
      {stats && (
        <Stack space="space.100">
          <Heading as="h4">How Nexura is working</Heading>
          <Inline space="space.150" shouldWrap>
            <Tile label="Comments read" value={stats.comments} />
            <Tile label="Screened out by rules (no AI)" value={stats.screenedOut} />
            <Tile label="Sent to AI" value={stats.extracted} />
            <Tile label="Promises recorded" value={stats.promises} />
          </Inline>
          <Text size="small">{screened}% of comments never reached the model. AI cost so far ≈ ${cost.toFixed(4)} ({stats.inputTokens} in / {stats.outputTokens} out tokens; zero in the default rules mode). Every promise is verified by code and every state is decided by rules.</Text>
        </Stack>
      )}
      <Stack space="space.150">
        <Heading as="h4">Settings</Heading>
        <Box>
          <Label labelFor="projects">Projects to watch (comma separated keys; empty = all)</Label>
          <Textfield id="projects" value={projects} onChange={(e) => setProjects(String(e.target.value ?? ''))} placeholder="ENGS, PLAT" />
        </Box>
        <Box>
          <Label labelFor="days">At-risk window (days before the promised date)</Label>
          <Textfield id="days" type="number" value={String(s.atRiskDays)} onChange={(e) => setS({ ...s, atRiskDays: Number(e.target.value) })} />
        </Box>
        <Box>
          <Label labelFor="tz">Timezone used to read “by Friday”, “end of month”</Label>
          <Textfield id="tz" value={s.timeZone} onChange={(e) => setS({ ...s, timeZone: String(e.target.value ?? '') })} placeholder="America/New_York" />
        </Box>
        <Box>
          <Label labelFor="ai">Extraction</Label>
          <RadioGroup
            name="ai"
            value={s.aiMode}
            options={[
              { label: 'Deterministic rules (default, no AI, no cost): clear promises are recorded, hedged or vague ones are left for you to confirm', value: 'rules' },
              { label: 'AI-assisted (optional): Atlassian-hosted Forge LLM proposes, and Nexura still verifies every quote and date in code', value: 'llm' },
            ]}
            onChange={(e) => setS({ ...s, aiMode: (e.target.value as 'llm' | 'rules') ?? 'rules' })}
          />
        </Box>
        <Stack space="space.075">
          <Label labelFor="notes">What Nexura writes into Jira (notes on support tickets are always internal, never visible to customers)</Label>
          {NOTE_LABELS.map(([k, label]) => (
            <Inline key={k} space="space.100" alignBlock="center">
              <Toggle id={`note-${k}`} isChecked={s.notes?.[k] ?? true} onChange={() => setS({ ...s, notes: { ...s.notes, [k]: !(s.notes?.[k] ?? true) } })} />
              <Label labelFor={`note-${k}`}>{label}</Label>
            </Inline>
          ))}
        </Stack>
        <ButtonGroup><Button appearance="primary" onClick={save}>Save settings</Button></ButtonGroup>
        <Text size="small">Saving needs Jira administrator permission.</Text>
      </Stack>
      <Stack space="space.100">
        <Heading as="h4">Privacy</Heading>
        <Text>Nexura stores quotes and references, not whole conversations, and never leaves Atlassian. Deleting a comment deletes every promise taken from it. To delete everything, type DELETE ALL.</Text>
        <Inline space="space.100" alignBlock="center">
          <Textfield id="purge" value={purge} onChange={(e) => setPurge(String(e.target.value ?? ''))} placeholder="DELETE ALL" />
          <Button appearance="danger" isDisabled={purge !== 'DELETE ALL'} onClick={doPurge}>Delete all Nexura data</Button>
        </Inline>
      </Stack>
    </Stack>
  );
}

/** Tabs are addressable: /jira/apps/<app>/<env>/insights opens Insights (used by the Rovo agent's chart link). */
const TAB_PATHS = ['escapes', 'inbox', 'customers', 'insights', 'activity', 'settings'];

function App() {
  const ctx = useProductContext();
  const accountId = ctx?.accountId;
  const [tab, setTab] = useState(0);
  const history = useRef<{ push: (p: string) => void; location: { pathname: string } } | null>(null);
  useEffect(() => {
    view.createHistory()
      .then((h: { push: (p: string) => void; location: { pathname: string } }) => {
        history.current = h;
        const seg = h.location.pathname.replace(/^\/+|\/+$/g, '').split('/').pop() ?? '';
        const i = TAB_PATHS.indexOf(seg);
        if (i >= 0) setTab(i);
      })
      .catch(() => undefined);
  }, []);
  const choose = (i: number) => {
    setTab(i);
    try { history.current?.push(`/${TAB_PATHS[i]}`); } catch { /* history is optional */ }
  };
  return (
    <Stack space="space.200">
      <Text>Quality escapes from your customers, scoped and on the clock. Every number is computed from your traceability register.</Text>
      <Tabs id="nexura-tabs" selected={tab} onChange={(i: number) => choose(i)}>
        <TabList>
          <Tab>Escapes</Tab>
          <Tab>Inbox</Tab>
          <Tab>Customers</Tab>
          <Tab>Insights</Tab>
          <Tab>Activity</Tab>
          <Tab>Settings</Tab>
        </TabList>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><Escapes /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><Inbox {...(accountId ? { accountId } : {})} /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><Customers /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><Insights /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><ActivityFeed /></Box></TabPanel>
        <TabPanel><Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}><SettingsTab /></Box></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
