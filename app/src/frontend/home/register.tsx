/** Settings: import the supplier's own parts, lots, shipments, stock and customers from CSV files. */
import React, { useEffect, useState } from 'react';
import { Button, ButtonGroup, CodeBlock, DynamicTable, FilePicker, Heading, Inline, Label, Lozenge, SectionMessage, Select, Stack, Text, Toggle } from '@forge/react';
import { REGISTER_COLUMNS, type RegisterKind } from '@nexura/core';
import { call } from '../shared/ui';

interface Picked { name: string; data: string; size: number }
interface Report { ok: boolean; saved: boolean; files: { name: string; kind: RegisterKind | null; rows: number }[]; problems: { file: string; row?: number; message: string }[]; problemCount: number; counts: Record<string, number> }
interface Status { imported: Record<string, number>; total: Record<string, number>; projects: string[] }

const KIND: Record<RegisterKind, string> = { customer: 'Customers', part: 'Parts', lot: 'Lots', shipment: 'Shipments', stock: 'Stock' };
const KINDS = Object.keys(KIND) as RegisterKind[];
const ORDERS = [{ label: 'Day first (31/12/2026)', value: 'dmy' }, { label: 'Month first (12/31/2026)', value: 'mdy' }];
/** Forge takes about 500 KB per call, and files travel as base64. */
const MAX_BYTES = 330_000;
const sum = (c: Record<string, number>) => KINDS.filter((k) => c[k]).map((k) => `${(c[k] ?? 0).toLocaleString('en-GB')} ${KIND[k].toLowerCase()}`).join(', ');

export function RegisterImportCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [source, setSource] = useState<{ files?: Picked[]; example?: boolean } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [order, setOrder] = useState(ORDERS[0]!);
  const [replace, setReplace] = useState(true);
  const [columns, setColumns] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = async () => setStatus(await call<Status>('register.status'));
  useEffect(() => { load().catch((e) => setMsg({ ok: false, text: String(e) })); }, []);

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  };
  const check = (src: { files?: Picked[]; example?: boolean }, o = order, r = replace) => guard(async () => {
    setReport(null); setSource(src);
    if (!src.example && !src.files?.length) return;
    if ((src.files ?? []).reduce((a, f) => a + f.size, 0) > MAX_BYTES) throw new Error('These files are over 330 KB together. Import them in smaller groups, with "Replace" turned off after the first.');
    setReport(await call<Report>('register.import', { ...src, save: false, replace: r, dateOrder: o.value }));
  });
  const save = () => guard(async () => {
    const r = await call<Report>('register.import', { ...source, save: true, replace, dateOrder: order.value });
    setReport(r.saved ? null : r);
    if (r.saved) { setMsg({ ok: true, text: `Imported ${sum(r.counts)}. New complaints use this register from now on.` }); await load(); }
  });
  const imported = status && KINDS.some((k) => status.imported[k]);

  return (
    <Stack space="space.150">
      <Heading as="h4">Your register</Heading>
      <Text>Nexura traces complaints against your own parts, lots, shipments, stock and customer requirements. Export them from your ERP or Excel as CSV and add the files here, all together. Nexura recognises each file by its column headings and checks every row before anything is saved.</Text>
      {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
      {imported && <Text>In use: {sum(status.imported)}.</Text>}
      {imported && !status.projects.length && <SectionMessage appearance="warning"><Text>No service project is watched yet. Add the one where customers send complaints, under Settings below.</Text></SectionMessage>}
      <FilePicker label="CSV files" description="Customers, parts, lots, shipments and stock (.csv, up to 3,000 rows at a time)" onChange={(files) => void check({ files: files.map((f) => ({ name: f.name, data: f.data, size: f.size })) })} />
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Stack space="space.050"><Label labelFor="reg-order">Dates like 03/12/2026 are</Label>
          <Select id="reg-order" options={ORDERS} value={order} onChange={(v: typeof order) => { setOrder(v); if (source) void check(source, v); }} /></Stack>
        <Inline space="space.075" alignBlock="center"><Toggle id="reg-replace" isChecked={replace} onChange={() => { setReplace(!replace); if (source) void check(source, order, !replace); }} /><Label labelFor="reg-replace">Replace my earlier import</Label></Inline>
      </Inline>
      {report && (
        <Stack space="space.100">
          <DynamicTable
            head={{ cells: [{ key: 'f', content: 'File' }, { key: 'k', content: 'Recognised as' }, { key: 'r', content: 'Rows' }] }}
            rows={report.files.map((f, i) => ({ key: String(i), cells: [
              { key: 'f', content: f.name },
              { key: 'k', content: f.kind ? <Lozenge appearance="success">{KIND[f.kind]}</Lozenge> : <Lozenge appearance="removed">Not recognised</Lozenge> },
              { key: 'r', content: f.rows.toLocaleString('en-GB') },
            ] }))}
          />
          {report.ok
            ? <SectionMessage appearance="success"><Text>Every row checks out. Nothing is saved until you press Import.</Text></SectionMessage>
            : (
              <SectionMessage appearance="error" title={`${report.problemCount} problem${report.problemCount === 1 ? '' : 's'} to fix; nothing was imported`}>
                {report.problems.map((p, i) => <Text key={String(i)}>{p.file}{p.row ? `, row ${p.row}` : ''}: {p.message}</Text>)}
                {report.problemCount > report.problems.length && <Text>And {report.problemCount - report.problems.length} more.</Text>}
              </SectionMessage>
            )}
        </Stack>
      )}
      <ButtonGroup>
        <Button appearance="primary" isDisabled={busy || !report?.ok} onClick={() => void save()}>{busy ? 'Working…' : 'Import'}</Button>
        <Button isDisabled={busy} onClick={() => void check({ example: true })}>Try the example files</Button>
        <Button appearance="subtle" onClick={() => setColumns(!columns)}>{columns ? 'Hide the columns' : 'Show the columns'}</Button>
        {imported && <Button appearance="subtle" isDisabled={busy} onClick={() => void guard(async () => { await call('register.remove'); await load(); setMsg({ ok: true, text: 'Imported register removed. Escapes already analysed are kept.' }); })}>Remove my import</Button>}
      </ButtonGroup>
      {columns && KINDS.map((k) => (
        <Stack key={k} space="space.050">
          <Text>{KIND[k]}. Required: {REGISTER_COLUMNS[k].filter((c) => c.required).map((c) => c.name).join(', ')}</Text>
          <CodeBlock language="text" text={REGISTER_COLUMNS[k].map((c) => c.name).join(',')} />
        </Stack>
      ))}
    </Stack>
  );
}
