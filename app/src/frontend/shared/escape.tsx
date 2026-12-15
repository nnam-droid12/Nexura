/** The quality-escape view: who, what, clocks, containment scope, scorecard, history, actions. */
import React from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Stack,
  Strong,
  Text,
  xcss,
  HorizontalBarChart,
} from '@forge/react';
import type { escapeView } from '../../resolvers/quality';
import { AssetsLots, MapButton } from './map';
import { GoalsAtRisk } from './goals';
import { PhotoFindings } from './photos';

export type EscapeViewModel = ReturnType<typeof escapeView>;

const tile = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.100', minWidth: '120px' });
const dangerTile = xcss({ borderColor: 'color.border.danger', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.medium', padding: 'space.100', minWidth: '120px', backgroundColor: 'color.background.danger' });
const n = (x: number) => x.toLocaleString('en-GB');

const CLOCK_APPEARANCE: Record<string, 'removed' | 'moved' | 'inprogress' | 'success' | 'default'> = { overdue: 'removed', due_soon: 'moved', open: 'inprogress', met: 'success', met_late: 'default' };
const CLOCK_WORD: Record<string, string> = { overdue: 'Overdue', due_soon: 'Due soon', open: 'Running', met: 'Met', met_late: 'Met late' };
const BAND: Record<string, 'success' | 'moved' | 'removed'> = { green: 'success', yellow: 'moved', red: 'removed' };

export function Tile({ label, value, danger }: { label: string; value: string | number; danger?: boolean }) {
  return (
    <Box xcss={danger ? dangerTile : tile}>
      <Stack space="space.050">
        <Text size="small">{label}</Text>
        <Heading as="h3">{typeof value === 'number' ? n(value) : value}</Heading>
      </Stack>
    </Box>
  );
}

const LINE_APPEARANCE: Record<string, 'error' | 'warning' | 'success' | 'information'> = { stopped: 'error', miss: 'error', tight: 'warning', safe: 'success', unknown: 'information' };
const LINE_WORD: Record<string, string> = { stopped: 'Line stopped', miss: 'Line will stop', tight: 'Tight', safe: 'Covered', unknown: 'Needs stock figures' };

const SHORT_OPTION: Record<string, string> = { clean_shipment: 'Clean truck on the road', sort: 'Sort crew', clean_stock: 'Our clean stock', new_production: 'New parts' };

/** When the customer's line runs out of good parts, and which supply gets there first. */
export function LineStop({ l }: { l: NonNullable<EscapeViewModel['lineStop']> }) {
  if (l.state === 'unknown') {
    return (
      <SectionMessage appearance="information" title="Line-stop countdown">
        <Text>{l.headline} Ask: {l.question}</Text>
        <Text size="small">The customer containment reply asks this. When the customer answers, by email or on their portal, Nexura reads the figures and starts the countdown by itself.</Text>
      </SectionMessage>
    );
  }
  return (
    <SectionMessage appearance={LINE_APPEARANCE[l.state]} title={`Line-stop countdown: good parts run out ${l.runoutLabel} (${l.runoutIn})`}>
      <Stack space="space.100">
        <Inline space="space.075" alignBlock="center" shouldWrap>
          <Lozenge appearance={l.state === 'safe' ? 'success' : l.state === 'tight' ? 'moved' : 'removed'} isBold>{LINE_WORD[l.state]}</Lozenge>
          <Strong>{l.headline}</Strong>
        </Inline>
        {l.runoutHours !== null && (
          <HorizontalBarChart
            title="Who gets there first? (hours from now)"
            subtitle="A bar longer than the customer's stock arrives after their line stops"
            data={[
              { label: 'Their good stock lasts', hours: l.runoutHours, status: 'Their stock' },
              ...l.options.map((o) => ({ label: SHORT_OPTION[o.key] ?? o.label, hours: o.hours, status: o.inTime ? 'In time' : 'Too late' })),
            ]}
            xAccessor="label"
            yAccessor="hours"
            colorAccessor="status"
            height={260}
            hideMenu
          />
        )}
        <DynamicTable
          head={{ cells: [{ key: 'how', content: 'How good parts get there' }, { key: 'when', content: 'Ready at the plant' }, { key: 'ok', content: 'In time?' }] }}
          rows={l.options.map((o) => ({ key: o.key, cells: [
            { key: 'how', content: <Stack space="space.025">{o.best ? <Strong>{o.label}</Strong> : <Text>{o.label}</Text>}<Text size="small">{o.detail}</Text></Stack> },
            { key: 'when', content: o.ready },
            { key: 'ok', content: <Lozenge appearance={o.inTime ? 'success' : 'removed'}>{o.inTime ? 'Yes' : 'Too late'}</Lozenge> },
          ] }))}
        />
        {l.advice.map((x) => <Text key={x}>→ {x}</Text>)}
        {l.basis && <Text size="small">{l.basis}</Text>}
      </Stack>
    </SectionMessage>
  );
}

export function EscapeView({ e, site, busy, onMilestone, onReanalyse }: {
  e: EscapeViewModel;
  site?: string | null;
  busy?: boolean;
  onMilestone?: (m: 'containment' | 'interim' | 'final') => void;
  onReanalyse?: () => void;
}) {
  const href = (key: string) => (site ? `${site}/browse/${key}` : `/browse/${key}`);
  const contain = e.clocks.find((c) => c.key === 'containment');
  const interim = e.clocks.find((c) => c.key === 'interim');
  const final = e.clocks.find((c) => c.key === 'final');
  const doneTasks = e.actions.filter((a) => a.done).length;
  const withTasks = e.actions.filter((a) => a.taskKey).length;

  return (
    <Stack space="space.200">
      <Stack space="space.075">
        <Inline space="space.075" shouldWrap alignBlock="center">
          <Lozenge appearance="removed" isBold>Quality escape</Lozenge>
          {e.flags.map((f) => <Lozenge key={f} appearance="removed">{f}</Lozenge>)}
        </Inline>
        <Heading as="h3">{e.customer ?? 'Unknown customer'}{e.plant ? ` · ${e.plant}` : ''}</Heading>
        <Text>
          {e.part ? <Strong>{e.part.partNo} {e.part.name}</Strong> : <Strong>Part not identified</Strong>}
          {e.part?.customerPartNo ? ` (their ${e.part.customerPartNo})` : ''} · {e.defect}
          {e.defectQty !== null ? ` · ${n(e.defectQty)} pcs reported` : ''}
          {e.lots.length ? ` · lot ${e.lots.join(', ')}` : ''} · reported {e.reportedLabel}
        </Text>
      </Stack>

      {e.lineStop && <LineStop l={e.lineStop} />}

      {e.cost && (
        <Stack space="space.075">
          <Heading as="h4">Cost of poor quality</Heading>
          <Inline space="space.100" shouldWrap>
            <Tile label="Cost so far" value={e.cost.committed} danger />
            {e.cost.atRisk && <Tile label="More at risk" value={e.cost.atRisk} />}
          </Inline>
          <Text><Strong>{e.cost.headline}</Strong></Text>
          {e.cost.lines.map((l) => <Text key={l.key} size="small">{l.amount} {l.label}{l.risk ? ' (at risk)' : ''}: {l.basis}</Text>)}
          {e.cost.missing.length > 0 && <Text size="small">Not counted, rate not set: {e.cost.missing.join(', ')}.</Text>}
        </Stack>
      )}

      {e.labels.length > 0 && (
        <SectionMessage appearance={e.labelMismatches.length ? 'warning' : 'information'} title="Read from the label photos (barcodes)">
          {e.labels.map((l) => <Text key={l.file}>{l.file}: {[l.part && `part ${l.part}`, l.lot && `lot ${l.lot}`, l.qty !== null && `${l.qty} pcs per box`, l.supplier && `supplier ${l.supplier}`].filter(Boolean).join(' · ')}</Text>)}
          {e.labelMismatches.map((m) => <Text key={m}><Strong>Label and email disagree:</Strong> {m}</Text>)}
        </SectionMessage>
      )}

      {e.issueKey && <PhotoFindings issueKey={e.issueKey} inspection={e.inspection} site={site} />}

      {e.questions.length > 0 && (
        <SectionMessage appearance="warning" title="Still to confirm with the customer">
          {e.questions.map((q) => <Text key={q}>• {q}</Text>)}
        </SectionMessage>
      )}

      {e.clocks.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">{e.customerName ?? 'Customer'} clocks</Heading>
          {e.clocks.map((c) => (
            <Stack key={c.key} space="space.050">
              <Inline space="space.100" alignBlock="center" spread="space-between">
                <Inline space="space.100" alignBlock="center">
                  <Lozenge appearance={CLOCK_APPEARANCE[c.state] ?? 'default'}>{CLOCK_WORD[c.state] ?? c.state}</Lozenge>
                  <Strong>{c.label} ({c.discipline})</Strong>
                </Inline>
                <Text>due {c.dueLabel} · {c.remaining}</Text>
              </Inline>
              {c.state !== 'met' && c.state !== 'met_late' && <ProgressBar value={c.pctUsed / 100} appearance={c.state === 'overdue' || c.state === 'due_soon' ? 'default' : 'default'} ariaLabel={`${c.label}: ${c.pctUsed}% of the allowed time used`} />}
              <Text size="small">Rule: {c.rule}</Text>
            </Stack>
          ))}
          {onMilestone && (
            <ButtonGroup>
              <Button appearance="primary" isDisabled={busy || !!contain?.state.startsWith('met')} onClick={() => onMilestone('containment')}>Containment confirmed</Button>
              <Button isDisabled={busy || !!interim?.state.startsWith('met')} onClick={() => onMilestone('interim')}>Interim 8D sent</Button>
              <Button isDisabled={busy || !!final?.state.startsWith('met')} onClick={() => onMilestone('final')}>8D closed</Button>
            </ButtonGroup>
          )}
        </Stack>
      )}

      {e.exposure && (
        <Stack space="space.100">
          <Heading as="h4">Containment scope</Heading>
          {e.issueKey && <MapButton issueKey={e.issueKey} />}
          {e.issueKey && <AssetsLots issueKey={e.issueKey} />}
          <Inline space="space.100" shouldWrap>
            <Tile label="Pieces at risk" value={e.exposure.totals.atRisk} danger />
            <Tile label="In our warehouse" value={e.exposure.totals.warehouse} />
            <Tile label="In transit" value={e.exposure.totals.inTransit} />
            <Tile label="Delivered" value={e.exposure.totals.delivered} />
            <Tile label="Suspect lots" value={e.exposure.suspects.length} />
          </Inline>
          <DynamicTable
            head={{ cells: [{ key: 'lot', content: 'Lot' }, { key: 'part', content: 'Part' }, { key: 'qty', content: 'Pcs' }, { key: 'made', content: 'Made' }, { key: 'why', content: 'Why suspect' }] }}
            rows={e.exposure.suspects.map((s) => ({ key: s.lotNo, cells: [
              { key: 'lot', content: s.reported ? <Strong>{s.lotNo}</Strong> : s.lotNo },
              { key: 'part', content: s.partNo },
              { key: 'qty', content: n(s.qty) },
              { key: 'made', content: `${s.made} · ${s.line}` },
              { key: 'why', content: s.why },
            ] }))}
          />
          {e.exposure.inTransit.length > 0 && (
            <Text><Strong>In transit:</Strong> {e.exposure.inTransit.map((s) => `${s.asn} (${n(s.qty)} pcs of ${s.lotNo} to ${s.to}${s.eta ? `, ETA ${s.eta}` : ''})`).join(' · ')}</Text>
          )}
          {e.exposure.byPlant.length > 0 && (
            <Text><Strong>Delivered:</Strong> {e.exposure.byPlant.map((p) => `${p.plant}: ${n(p.qty)} pcs (${p.asns.join(', ')})`).join(' · ')}</Text>
          )}
          {e.exposure.warehouse.length > 0 && (
            <Text><Strong>Our stock:</Strong> {e.exposure.warehouse.map((s) => `${n(s.qty)} pcs of ${s.lotNo} at ${s.location}`).join(' · ')}</Text>
          )}
        </Stack>
      )}

      {e.scorecard && (
        <Stack space="space.075">
          <Heading as="h4">Scorecard impact</Heading>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text>{e.customerName} PPM ({e.scorecard.windowDays} days)</Text>
            <Lozenge appearance={BAND[e.scorecard.bandBefore]}>{`${e.scorecard.ppmBefore} ${e.scorecard.bandBefore}`}</Lozenge>
            <Text>→</Text>
            <Lozenge appearance={BAND[e.scorecard.bandAfter]} isBold>{`${e.scorecard.ppmAfter} ${e.scorecard.bandAfter}`}</Lozenge>
          </Inline>
          <Text size="small">{n(e.scorecard.rejectsAfter)} rejects on {n(e.scorecard.shipped)} pcs shipped.{e.scorecard.rejectsToNextBand !== null ? ` ${n(e.scorecard.rejectsToNextBand)} more rejects would move ${e.customerName} to the next band.` : ''}</Text>
        </Stack>
      )}

      {e.issueKey && <GoalsAtRisk issueKey={e.issueKey} site={site} />}

      {(e.recurrence.length > 0 || e.sameLine.length > 0) && (
        <SectionMessage appearance={e.recurrence.some((r) => r.closed) ? 'error' : 'warning'} title="This has happened before">
          {e.recurrence.map((r) => (
            <Text key={r.id}>Same defect on {e.part?.partNo} reported {r.when} ({r.qty ?? '?'} pcs).{r.closed ? ` Its 8D was closed ${r.closed}: the corrective action did not hold.` : ' Its 8D is still open.'}</Text>
          ))}
          {e.sameLine.length > 0 && <Text>Other escapes from the same line: {e.sameLine.join(', ')}.</Text>}
        </SectionMessage>
      )}

      {e.actions.length > 0 && (
        <Stack space="space.075">
          <Heading as="h4">Immediate actions{withTasks ? ` · ${doneTasks}/${withTasks} done` : ''}{e.actions.some((a) => a.agent) ? ` · ${e.actions.filter((a) => a.agent).length} with the agent` : ''}</Heading>
          {e.actions.map((a, i) => (
            <Inline key={a.key} space="space.100" alignBlock="start">
              <Text>{i + 1}.</Text>
              <Stack space="space.025">
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  {a.taskKey && <Link href={href(a.taskKey)} openNewTab>{a.taskKey}</Link>}
                  {a.status && <Lozenge appearance={a.done ? 'success' : 'inprogress'}>{a.status}</Lozenge>}
                  {a.draft === 'pending' && <Lozenge appearance="moved">Draft waiting for approval</Lozenge>}
                  {a.draft === 'sent' && <Lozenge appearance="success">Approved and sent</Lozenge>}
                  {a.assignee && <Lozenge appearance={a.agent ? 'new' : 'default'}>{a.agent ? `Agent: ${a.assignee}` : a.assignee}</Lozenge>}
                  <Strong>{a.title}</Strong>
                </Inline>
                <Text size="small">{a.detail}</Text>
              </Stack>
            </Inline>
          ))}
        </Stack>
      )}

      {e.d2 && (
        <Stack space="space.075">
          <Heading as="h4">D2 problem description (draft from facts)</Heading>
          {e.d2.split('\n').map((l) => <Text key={l}>{l}</Text>)}
        </Stack>
      )}

      {onReanalyse && (
        <Inline space="space.100">
          <Button appearance="subtle" isDisabled={busy} onClick={onReanalyse}>Re-analyse from the request</Button>
        </Inline>
      )}
    </Stack>
  );
}
