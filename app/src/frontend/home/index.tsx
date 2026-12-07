import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, Label, SectionMessage, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, Textfield, Toggle, xcss } from '@forge/react';
import { view } from '@forge/bridge';
import { call } from '../shared/ui';
import { Escapes, QualityDemoCard } from './quality';

interface Quality { projects: string[]; actionsProject: string; taskType: string; createTasks: boolean; timeZone: string; holidays: string[]; windowHours: number; inspectionSpace: string; supplierName: string; confluenceSpace: string; sortCrewHours: number; sortRatePerHour: number; transitHours: number; productionHours: number; currency: string; sortCostPerHour: number; premiumFreight: number }
const val = (e: { target: { value?: unknown } }) => String(e.target.value ?? '');
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function SettingsTab() {
  const [q, setQ] = useState<Quality | null>(null);
  const [projects, setProjects] = useState('');
  const [holidays, setHolidays] = useState('');
  const [purge, setPurge] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const apply = (x: Quality) => { setQ(x); setProjects(x.projects.join(', ')); setHolidays(x.holidays.join(', ')); };
  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
  useEffect(() => { call<Quality>('settings.get').then(apply).catch(fail); }, []);
  const save = async () => {
    try {
      apply(await call<Quality>('settings.save', { quality: { ...q, projects: list(projects), holidays: list(holidays) } }));
      setMsg({ ok: true, text: 'Settings saved.' });
    } catch (e) { fail(e); }
  };
  const doPurge = async () => {
    try { await call('admin.purge', { confirm: purge }); setPurge(''); setMsg({ ok: true, text: 'All Nexura data deleted. Jira tickets and Assets objects are not affected.' }); } catch (e) { fail(e); }
  };
  return (
    <Stack space="space.300">
      <QualityDemoCard />
      {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
      {!q ? <Spinner label="Loading settings" /> : (
        <Stack space="space.150">
          <Heading as="h4">Settings</Heading>
          <Box><Label labelFor="projects">Service projects where customer complaints arrive (keys, comma separated)</Label><Textfield id="projects" value={projects} onChange={(e) => setProjects(val(e))} placeholder="KCQ" /></Box>
          <Box><Label labelFor="inspection">Space for photo inspections by the Nexura Photo Inspector agent (an ordinary Jira space; empty = off)</Label><Textfield id="inspection" value={q.inspectionSpace ?? ''} onChange={(e) => setQ({ ...q, inspectionSpace: val(e) })} /></Box>
          <Box><Label labelFor="actions">Project for containment tasks (empty = same project as the complaint)</Label><Textfield id="actions" value={q.actionsProject} onChange={(e) => setQ({ ...q, actionsProject: val(e) })} /></Box>
          <Box><Label labelFor="type">Work type for containment tasks</Label><Textfield id="type" value={q.taskType} onChange={(e) => setQ({ ...q, taskType: val(e) })} /></Box>
          <Inline space="space.100" alignBlock="center"><Toggle id="tasks" isChecked={q.createTasks} onChange={() => setQ({ ...q, createTasks: !q.createTasks })} /><Label labelFor="tasks">Create containment tasks automatically</Label></Inline>
          <Box><Label labelFor="tz">Plant timezone</Label><Textfield id="tz" value={q.timeZone} onChange={(e) => setQ({ ...q, timeZone: val(e) })} /></Box>
          <Box><Label labelFor="hol">Plant holidays (YYYY-MM-DD, comma separated)</Label><Textfield id="hol" value={holidays} onChange={(e) => setHolidays(val(e))} /></Box>
          <Box><Label labelFor="win">Suspect window: hours before and after a reported lot</Label><Textfield id="win" type="number" value={String(q.windowHours)} onChange={(e) => setQ({ ...q, windowHours: Number(val(e)) })} /></Box>
          <Box><Label labelFor="conf">Confluence space key for the living 8D reports (empty = off)</Label><Textfield id="conf" value={q.confluenceSpace ?? ''} onChange={(e) => setQ({ ...q, confluenceSpace: val(e) })} /></Box>
          <Box><Label labelFor="supplier">Our company name (signs the replies Nexura drafts to customers)</Label><Textfield id="supplier" value={q.supplierName} onChange={(e) => setQ({ ...q, supplierName: val(e) })} /></Box>
          <Box><Label labelFor="crew">Line-stop countdown: hours for a sort crew to reach a customer plant</Label><Textfield id="crew" type="number" value={String(q.sortCrewHours)} onChange={(e) => setQ({ ...q, sortCrewHours: Number(val(e)) })} /></Box>
          <Box><Label labelFor="rate">Parts one sort crew checks per hour</Label><Textfield id="rate" type="number" value={String(q.sortRatePerHour)} onChange={(e) => setQ({ ...q, sortRatePerHour: Number(val(e)) })} /></Box>
          <Box><Label labelFor="transit">Truck time from our warehouse to the customer plant (hours)</Label><Textfield id="transit" type="number" value={String(q.transitHours)} onChange={(e) => setQ({ ...q, transitHours: Number(val(e)) })} /></Box>
          <Box><Label labelFor="prod">Hours to run a fresh batch of parts</Label><Textfield id="prod" type="number" value={String(q.productionHours)} onChange={(e) => setQ({ ...q, productionHours: Number(val(e)) })} /></Box>
          <Box><Label labelFor="cur">Currency symbol for costs</Label><Textfield id="cur" value={q.currency} onChange={(e) => setQ({ ...q, currency: val(e) })} /></Box>
          <Box><Label labelFor="sortcost">Sort labour cost per crew-hour</Label><Textfield id="sortcost" type="number" value={String(q.sortCostPerHour)} onChange={(e) => setQ({ ...q, sortCostPerHour: Number(val(e)) })} /></Box>
          <Box><Label labelFor="freight">Cost of one premium (express) freight run</Label><Textfield id="freight" type="number" value={String(q.premiumFreight)} onChange={(e) => setQ({ ...q, premiumFreight: Number(val(e)) })} /></Box>
          <Inline><Button appearance="primary" onClick={save}>Save settings</Button></Inline>
        </Stack>
      )}
      <AssetsFieldCard />
      <Stack space="space.100">
        <Heading as="h4">Delete data</Heading>
        <Text>Deletes every escape, 8D and register record Nexura stores. To confirm, type DELETE ALL.</Text>
        <Inline space="space.100" alignBlock="center">
          <Textfield id="purge" value={purge} onChange={(e) => setPurge(val(e))} placeholder="DELETE ALL" />
          <Button appearance="danger" isDisabled={purge !== 'DELETE ALL'} onClick={doPurge}>Delete all Nexura data</Button>
        </Inline>
      </Stack>
    </Stack>
  );
}

/** Tabs are addressable: /jira/apps/<app>/<env>/escapes. */
const TAB_PATHS = ['escapes', 'settings'];
const pad = xcss({ paddingTop: 'space.200', width: '100%' });

function App() {
  const [tab, setTab] = useState(0);
  const history = useRef<{ push: (p: string) => void; location: { pathname: string } } | null>(null);
  useEffect(() => {
    view.createHistory()
      .then((h: { push: (p: string) => void; location: { pathname: string } }) => {
        history.current = h;
        const i = TAB_PATHS.indexOf(h.location.pathname.replace(/^\/+|\/+$/g, '').split('/').pop() ?? '');
        if (i >= 0) setTab(i);
      })
      .catch(() => undefined);
  }, []);
  const choose = (i: number) => {
    setTab(i);
    try { history.current?.push(`/${TAB_PATHS[i]}`); } catch { /* history is optional */ }
  };
  return (
    <Tabs id="nexura-tabs" selected={tab} onChange={(i: number) => choose(i)}>
      <TabList><Tab>Automotive Quality Escapes</Tab><Tab>Settings</Tab></TabList>
      <TabPanel><Box xcss={pad}><Escapes /></Box></TabPanel>
      <TabPanel><Box xcss={pad}><SettingsTab /></Box></TabPanel>
    </Tabs>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);

/** Admin: create the "Suspect lots" Assets field, so complaints open Jira's object graph of their lots. */
function AssetsFieldCard() {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string; next?: string } | null>(null);
  const [key, setKey] = useState('');
  const run = async (fn: () => Promise<{ ok: boolean; text: string; next?: string }>) => {
    setBusy(true); setOut(null);
    try { setOut(await fn()); } catch (e) { setOut({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  };
  return (
    <Stack space="space.100">
      <Heading as="h4">Suspect lots as Assets objects</Heading>
      <Text>Adds an Assets field "Suspect lots" to your complaint spaces. Nexura fills it with the suspect lots from the register, so each complaint opens Jira's object graph: coil, lots, shipments and customer plants.</Text>
      <Inline space="space.100" alignBlock="center">
        <Button isDisabled={busy} onClick={() => void run(async () => {
          const r = await call<{ fieldId: string; created: boolean; screens: string[]; next: string }>('assets.field', {});
          return r.fieldId ? { ok: true, text: `${r.created ? 'Created' : 'Found'} the field ${r.fieldId}. Added to ${r.screens.length ? r.screens.join(', ') : 'no screens'}.`, next: r.next } : { ok: true, text: 'One more step in Jira:', next: r.next };
        })}>Create the Assets field</Button>
        <Textfield id="linkkey" value={key} onChange={(e) => setKey(val(e))} placeholder="KCQ-21" />
        <Button isDisabled={busy || !key} onClick={() => void run(async () => {
          const r = await call<{ linked: string[]; field?: string; reason?: string }>('assets.link', { issueKey: key.trim().toUpperCase() });
          return r.linked.length ? { ok: true, text: `Linked ${r.linked.join(', ')} in "${r.field}" on ${key}.` } : { ok: false, text: `Not linked: ${r.reason}` };
        })}>Link the lots now</Button>
      </Inline>
      {out && <SectionMessage appearance={out.ok ? 'success' : 'warning'}><Text>{out.text}</Text>{out.next && <Text>{out.next}</Text>}</SectionMessage>}
    </Stack>
  );
}
