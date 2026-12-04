/** Photo findings from the Nexura Photo Inspector agent, shown once a person approved them. */
import React, { useEffect, useState } from 'react';
import { Heading, Inline, Link, Lozenge, SectionMessage, Stack, Text } from '@forge/react';
import { call } from './ui';

interface Photo { file: string; shows: string; defect: string; where: string; size: string; count: number | null; observation: string; confidence: string }
interface Findings { photos: Photo[]; defect: string; summary: string; matchesComplaint: string; matchReason: string; checks: string[]; model: string; approvedBy?: string; approvedAt?: string }

const WORD: Record<string, string> = { crack: 'Crack / fracture', burr: 'Burr / sharp edge', dimensional: 'Dimensional', missing_feature: 'Missing feature', weld: 'Weld defect', thread: 'Thread defect', corrosion: 'Corrosion', contamination: 'Contamination', mixed_parts: 'Mixed / wrong parts', label: 'Label / packaging', cosmetic: 'Cosmetic', porosity: 'Porosity', other: 'Other', none: 'No defect visible', unclear: 'Unclear' };

export function PhotoFindings({ issueKey, inspection, site }: { issueKey: string; inspection?: { key: string; assigned: boolean } | null; site?: string | null }) {
  const [f, setF] = useState<Findings | null>(null);
  useEffect(() => { void call<{ findings: Findings | null }>('escape.photos', { issueKey }).then((r) => setF(r.findings)).catch(() => setF(null)); }, [issueKey]);
  if (!f) {
    if (!inspection) return null;
    return (
      <Stack space="space.050">
        <Heading as="h4">Photo inspection</Heading>
        <Text>
          <Link href={site ? `${site}/browse/${inspection.key}` : `/browse/${inspection.key}`} openNewTab>{inspection.key}</Link>
          {inspection.assigned ? ': the Nexura Photo Inspector agent is reading the photos. Open it to review and approve the findings.' : ': assign it to Nexura Photo Inspector to have the photos read.'}
        </Text>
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
      <Text size="small">Read by the Nexura Photo Inspector agent ({f.model}){f.approvedBy ? `, approved by ${f.approvedBy}` : ''}. Describes what is visible; root cause stays with the team.</Text>
    </Stack>
  );
}
