/** Customer portal: live containment tracker on the customer's own request. */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Heading, Inline, Lozenge, ProgressBar, SectionMessage, Spinner, Stack, Strong, Text, useProductContext } from '@forge/react';
import { call } from '../shared/ui';

type StepState = 'done' | 'in_progress' | 'planned';
interface Tracker {
  requestKey: string; part: string; lots: string[]; suspectLots: string[];
  steps: { label: string; state: StepState; detail?: string }[];
  milestones: { label: string; due: string; state: StepState; doneAt: string | null }[];
  supply: { goodPartsBy: string; how: string; yourStockLastsUntil: string; inTime: boolean } | null;
  updated: string; timeZone: string;
}

const LOZ: Record<StepState, { appearance: 'success' | 'inprogress' | 'default'; text: string }> = {
  done: { appearance: 'success', text: 'Done' }, in_progress: { appearance: 'inprogress', text: 'In progress' }, planned: { appearance: 'default', text: 'Planned' },
};

function App() {
  const ctx = useProductContext();
  const key = (ctx?.extension as { request?: { key?: string } } | undefined)?.request?.key;
  const [t, setT] = useState<Tracker | null | undefined>(undefined);
  useEffect(() => {
    if (!key) return;
    void call<{ tracker: Tracker | null }>('portal.tracker', { requestKey: key }).then((r) => setT(r.tracker)).catch(() => setT(null));
  }, [key]);

  if (t === undefined) return <Spinner label="Loading" />;
  if (!t) return null;
  const doneSteps = t.steps.filter((s) => s.state === 'done').length;
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading as="h3">Containment progress</Heading>
        <Text>Part {t.part}{t.lots.length ? `, lot ${t.lots.join(', ')}` : ''}. {t.suspectLots.length ? `Lots treated as suspect for you: ${t.suspectLots.join(', ')}.` : ''}</Text>
      </Stack>
      {t.supply && (
        <SectionMessage appearance={t.supply.inTime ? 'success' : 'warning'} title={`Good parts for your line by ${t.supply.goodPartsBy}`}>
          <Text>{t.supply.how}. Your good stock lasts until about {t.supply.yourStockLastsUntil}.</Text>
        </SectionMessage>
      )}
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center"><Strong>Containment steps</Strong><Text>{doneSteps} of {t.steps.length} done</Text></Inline>
        <ProgressBar value={t.steps.length ? doneSteps / t.steps.length : 0} ariaLabel="Containment steps done" />
        {t.steps.map((s) => (
          <Stack key={s.label} space="space.025">
            <Inline space="space.100" alignBlock="center"><Lozenge appearance={LOZ[s.state].appearance}>{LOZ[s.state].text}</Lozenge><Text>{s.label}</Text></Inline>
            {s.detail && <Text size="small">{s.detail}</Text>}
          </Stack>
        ))}
      </Stack>
      <Stack space="space.075">
        <Strong>Your deadlines</Strong>
        {t.milestones.map((m) => (
          <Inline key={m.label} space="space.100" alignBlock="center"><Lozenge appearance={LOZ[m.state].appearance}>{m.state === 'done' ? 'Done' : 'Due'}</Lozenge><Text>{m.label}: {m.doneAt ? `done ${m.doneAt}` : `due ${m.due}`}</Text></Inline>
        ))}
      </Stack>
      <Text size="small">Updated {t.updated} ({t.timeZone}). Live from our quality system.</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
