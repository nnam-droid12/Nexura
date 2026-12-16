/** Photo findings from the Nexura Photo Inspector agent, shown once a person approved them. */
import React, { useEffect, useState } from 'react';
import { Button, Heading, Inline, Link, Lozenge, SectionMessage, Stack, Text } from '@forge/react';
import { call } from './ui';

interface Photo { file: string; shows: string; defect: string; where: string; size: string; count: number | null; observation: string; confidence: string }
interface Findings { photos: Photo[]; defect: string; summary: string; matchesComplaint: string; matchReason: string; checks: string[]; model: string; approvedBy?: string; approvedAt?: string }

const WORD: Record<string, string> = { crack: 'Crack / fracture', burr: 'Burr / sharp edge', dimensional: 'Dimensional', missing_feature: 'Missing feature', weld: 'Weld defect', thread: 'Thread defect', corrosion: 'Corrosion', contamination: 'Contamination', mixed_parts: 'Mixed / wrong parts', label: 'Label / packaging', cosmetic: 'Cosmetic', porosity: 'Porosity', other: 'Other', none: 'No defect visible', unclear: 'Unclear' };

export function PhotoFindings({ issueKey, inspection, site }: { issueKey: string; inspection?: { key: string; assigned: boolean } | null; site?: string | null }) {
  const [f, setF] = useState<Findings | null>(null);
  useEffect(() => { void call<{ findings: Findings | null; available: boolean }>('escape.photos', { issueKey }).then((r) => { setF(r.findings); setAvailable(r.available); }).catch(() => setF(null)); }, [issueKey]);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [handed, setHanded] = useState<string | null>(null);
  const href = (k: string) => (site ? `${site}/browse/${k}` : `/browse/${k}`);
  const ask = async () => {
    setBusy(true); setMsg(null);
    try { const r = await call<{ key: string }>('escape.inspect', { issueKey }); setHanded(r.key); setMsg({ ok: true, text: `${r.key} is ready with the photos. Open it and choose Nexura Photo Inspector as the assignee: the agent starts, and asks you before it posts anything.` }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  const key = handed ?? inspection?.key;
  const button = <Inline space="space.100" alignBlock="center"><Button appearance={f ? 'subtle' : 'default'} isDisabled={busy} onClick={ask}>{busy ? 'Preparing…' : f ? 'Inspect the photos again' : 'Prepare a photo inspection'}</Button>{key && <Link href={href(key)} openNewTab>{key}</Link>}</Inline>;
  const note = msg && <SectionMessage appearance={msg.ok ? 'success' : 'warning'}><Text>{msg.text}</Text></SectionMessage>;
  if (!f && !available) return null;
  if (!f) {
    return (
      <Stack space="space.075">
        <Heading as="h4">Photo inspection</Heading>
        <Text size="small">The Nexura Photo Inspector agent reads the photos on this complaint, describes the defect and checks the labels against the email. Nothing is posted until you approve.</Text>
        {button}
        {note}
      </Stack>
    );
  }
  const warn = f.matchesComplaint === 'no' || f.checks.some((c) => /but the complaint|may not show|does not mention/.test(c));
  return (
    <Stack space="space.075">
      <Heading as="h4">Photo inspection</Heading>
      <Inline space="space.075" alignBlock="center" shouldWrap>
        <Lozenge appearance={f.defect === 'none' ? 'success' : 'removed'}>{WORD[f.defect] ?? f.defect}</Lozenge>
        <Text>{f.summary}</Text>
      </Inline>
      {f.photos.map((p) => (
        <Text key={p.file} size="small">{p.file}: {WORD[p.defect] ?? p.defect}{p.where ? ` at ${p.where}` : ''}{p.count !== null ? `, ${p.count} pcs visible` : ''} ({p.confidence} confidence). {p.observation}</Text>
      ))}
      {f.checks.length > 0 && (
        <SectionMessage appearance={warn ? 'warning' : 'information'}>
          {f.checks.map((c) => <Text key={c}>{c}</Text>)}
        </SectionMessage>
      )}
      {button}
      {note}
      <Text size="small">Read by the Nexura Photo Inspector agent ({f.model}){f.approvedBy ? `, approved by ${f.approvedBy}` : ''}. Describes what is visible; root cause stays with the team.</Text>
    </Stack>
  );
}
