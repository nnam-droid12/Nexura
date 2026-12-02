/** The 8D record on a quality escape: fill it in, see what still blocks closing. */
import React, { useEffect, useState } from 'react';
import { Box, Button, Checkbox, Heading, Inline, Label, Lozenge, SectionMessage, Spinner, Stack, Text, TextArea, Textfield, xcss } from '@forge/react';
import { call } from './ui';

interface Sort { location: string; inspected: number; rejected: number; at: string; lotNos?: string[] }
interface EightD {
  d1Team?: string[]; d2Problem?: string;
  d4RootCause?: { occurrence?: string; escape?: string; verified?: boolean };
  d5Actions?: string;
  d6Implemented?: { at?: string; evidence?: string; verifiedEffective?: boolean };
  d7Prevent?: { pfmeaUpdated?: boolean; controlPlanUpdated?: boolean; lessonsLearned?: string };
}
interface Data { gate: { ok: boolean; missing: string[] }; eightD: EightD; sorts: Sort[]; sortSummary: { inspected: number; rejected: number; rejectRatePct: number }; containedAt: string | null }

const box = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.150' });
const val = (e: { target: { value?: unknown } }) => String(e.target.value ?? '');
const n = (x: number) => x.toLocaleString('en-GB');

export function EightDCard({ issueKey }: { issueKey: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [e, setE] = useState<EightD>({});
  const [team, setTeam] = useState('');
  const [sortsCsv, setSortsCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState(false);

  const load = async () => {
    const r = await call<{ eightD: Data | null }>('escape.8d', { issueKey });
    if (r.eightD) { setD(r.eightD); setE(r.eightD.eightD); setTeam((r.eightD.eightD.d1Team ?? []).join(', ')); }
  };
  useEffect(() => { void load(); }, [issueKey]);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const patch = { ...e, d1Team: team.split(',').map((x) => x.trim()).filter(Boolean), ...(sortsCsv.trim() ? { sortsCsv } : {}) };
      const r = await call<{ eightD: Data; gate: { ok: boolean; missing: string[] } }>('escape.8d.save', { issueKey, patch });
      setD(r.eightD); setSortsCsv('');
      setMsg({ ok: true, text: r.gate.ok ? '8D saved. Everything needed to close is in place.' : `8D saved. ${r.gate.missing.length} item(s) still block closing.` });
    } catch (err) { setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) }); } finally { setBusy(false); }
  };

  if (!d) return <Spinner label="Loading 8D" />;
  const rc = e.d4RootCause ?? {};
  const d6 = e.d6Implemented ?? {};
  const d7 = e.d7Prevent ?? {};

  return (
    <Box xcss={box}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" spread="space-between">
          <Inline space="space.100" alignBlock="center">
            <Heading as="h4">8D report</Heading>
            {d.gate.ok ? <Lozenge appearance="success">Ready to close</Lozenge> : <Lozenge appearance="removed">{`${d.gate.missing.length} item${d.gate.missing.length === 1 ? '' : 's'} block closing`}</Lozenge>}
          </Inline>
          <Button appearance="subtle" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Edit 8D'}</Button>
        </Inline>
        {!d.gate.ok && (
          <SectionMessage appearance="warning" title="Before this complaint can close">
            {d.gate.missing.map((m) => <Text key={m}>• {m}</Text>)}
          </SectionMessage>
        )}
        {d.sorts.length > 0 && <Text>Sort results: {n(d.sortSummary.inspected)} inspected, {n(d.sortSummary.rejected)} rejected ({d.sortSummary.rejectRatePct}%) across {d.sorts.length} location{d.sorts.length === 1 ? '' : 's'}.</Text>}
        {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
        {open && (
          <Stack space="space.150">
            <Box>
              <Label labelFor="d1">D1 Team (comma separated)</Label>
              <Textfield id="d1" value={team} onChange={(ev) => setTeam(val(ev))} placeholder="SQE, press line lead, tool room, quality manager" />
            </Box>
            <Box>
              <Label labelFor="d2">D2 Problem description (drafted from facts)</Label>
              <TextArea id="d2" value={e.d2Problem ?? ''} onChange={(ev) => setE({ ...e, d2Problem: val(ev) })} />
            </Box>
            <Box>
              <Label labelFor="sorts">D3 Sort results: one line per location: location, inspected, rejected, lots</Label>
              <TextArea id="sorts" value={sortsCsv} onChange={(ev) => setSortsCsv(val(ev))} placeholder={'Kelbrook FG Warehouse, 1200, 0, L2612\nSunderland Assembly, 7200, 31, L2610 L2611'} />
            </Box>
            <Box>
              <Label labelFor="d4o">D4 Occurrence root cause (why it was made)</Label>
              <TextArea id="d4o" value={rc.occurrence ?? ''} onChange={(ev) => setE({ ...e, d4RootCause: { ...rc, occurrence: val(ev) } })} />
            </Box>
            <Box>
              <Label labelFor="d4e">D4 Escape root cause (why it was not detected)</Label>
              <TextArea id="d4e" value={rc.escape ?? ''} onChange={(ev) => setE({ ...e, d4RootCause: { ...rc, escape: val(ev) } })} />
            </Box>
            <Checkbox label="D4 root cause verified (the defect was turned on and off)" isChecked={!!rc.verified} onChange={() => setE({ ...e, d4RootCause: { ...rc, verified: !rc.verified } })} />
            <Box>
              <Label labelFor="d5">D5 Permanent corrective actions</Label>
              <TextArea id="d5" value={e.d5Actions ?? ''} onChange={(ev) => setE({ ...e, d5Actions: val(ev) })} />
            </Box>
            <Checkbox label="D6 Corrective actions implemented" isChecked={!!d6.at} onChange={() => setE({ ...e, d6Implemented: { ...d6, at: d6.at ? undefined : new Date().toISOString() } })} />
            <Box>
              <Label labelFor="d6e">D6 Effectiveness evidence (e.g. 3 production runs, 0 cracks in 14,400 pcs)</Label>
              <TextArea id="d6e" value={d6.evidence ?? ''} onChange={(ev) => setE({ ...e, d6Implemented: { ...d6, evidence: val(ev) } })} />
            </Box>
            <Checkbox label="D6 Effectiveness verified" isChecked={!!d6.verifiedEffective} onChange={() => setE({ ...e, d6Implemented: { ...d6, verifiedEffective: !d6.verifiedEffective } })} />
            <Checkbox label="D7 PFMEA updated" isChecked={!!d7.pfmeaUpdated} onChange={() => setE({ ...e, d7Prevent: { ...d7, pfmeaUpdated: !d7.pfmeaUpdated } })} />
            <Checkbox label="D7 Control plan updated" isChecked={!!d7.controlPlanUpdated} onChange={() => setE({ ...e, d7Prevent: { ...d7, controlPlanUpdated: !d7.controlPlanUpdated } })} />
            <Box>
              <Label labelFor="d7l">D7 Lessons learned</Label>
              <TextArea id="d7l" value={d7.lessonsLearned ?? ''} onChange={(ev) => setE({ ...e, d7Prevent: { ...d7, lessonsLearned: val(ev) } })} />
            </Box>
            <Inline space="space.100">
              <Button appearance="primary" isDisabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save 8D'}</Button>
            </Inline>
            <Text size="small">When this complaint is moved to a done status, the Nexura 8D closure gate checks this record (once an admin adds the validator to the workflow).</Text>
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
