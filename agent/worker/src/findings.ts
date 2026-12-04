/**
 * What the Photo Inspector asks Gemini, how the answer is checked, and how it is shown.
 * Pure functions: no network, so they are unit-tested.
 */

export const DEFECTS = ['crack', 'burr', 'dimensional', 'missing_feature', 'weld', 'thread', 'corrosion', 'contamination', 'mixed_parts', 'label', 'cosmetic', 'porosity', 'other', 'none', 'unclear'] as const;
export type Defect = (typeof DEFECTS)[number];

export const DEFECT_WORD: Record<Defect, string> = {
  crack: 'Crack / fracture', burr: 'Burr / sharp edge', dimensional: 'Dimensional', missing_feature: 'Missing feature', weld: 'Weld defect',
  thread: 'Thread defect', corrosion: 'Corrosion', contamination: 'Contamination', mixed_parts: 'Mixed / wrong parts', label: 'Label / packaging',
  cosmetic: 'Cosmetic (scratch, dent)', porosity: 'Porosity', other: 'Other', none: 'No defect visible', unclear: 'Unclear from the photo',
};

export interface PhotoFinding {
  file: string;
  shows: 'label' | 'part' | 'packaging' | 'equipment' | 'other';
  defect: Defect;
  where: string;
  size: string;
  count: number | null;
  label: { partNo: string | null; lotNo: string | null; qty: number | null; supplier: string | null };
  observation: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface Findings {
  issueKey: string;
  photos: PhotoFinding[];
  defect: Defect;
  summary: string;
  matchesComplaint: 'yes' | 'no' | 'unclear';
  matchReason: string;
  checks: string[];
  model: string;
  at: string;
}

/** JSON schema Gemini must answer in (OpenAPI subset). */
export const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    photos: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          shows: { type: 'STRING', enum: ['label', 'part', 'packaging', 'equipment', 'other'] },
          defect: { type: 'STRING', enum: [...DEFECTS] },
          where: { type: 'STRING' },
          size: { type: 'STRING' },
          count: { type: 'INTEGER', nullable: true },
          partNo: { type: 'STRING', nullable: true },
          lotNo: { type: 'STRING', nullable: true },
          qty: { type: 'INTEGER', nullable: true },
          supplier: { type: 'STRING', nullable: true },
          observation: { type: 'STRING' },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
        },
        required: ['index', 'shows', 'defect', 'where', 'size', 'observation', 'confidence'],
      },
    },
    defect: { type: 'STRING', enum: [...DEFECTS] },
    summary: { type: 'STRING' },
    matchesComplaint: { type: 'STRING', enum: ['yes', 'no', 'unclear'] },
    matchReason: { type: 'STRING' },
  },
  required: ['photos', 'defect', 'summary', 'matchesComplaint', 'matchReason'],
} as const;

export function inspectionPrompt(issue: { key: string; summary: string; description: string }, files: string[], correction?: string): string {
  return [
    'You are an experienced supplier quality engineer at an automotive metal-stamping supplier.',
    'A customer (a car or truck plant) has reported nonconforming parts. Inspect the attached photos, in order.',
    `Photos: ${files.map((f, i) => `${i + 1}. ${f}`).join('; ')}.`,
    '',
    `Complaint ${issue.key}: ${issue.summary}`,
    issue.description ? `Complaint text: ${issue.description.slice(0, 3000)}` : 'Complaint text: (none)',
    '',
    'For each photo:',
    '- shows: what the photo shows (a box label, the part itself, packaging, equipment, or other).',
    '- defect: the defect visible ON THAT PHOTO, from the list. Use "none" if the part looks fine, "unclear" if the photo cannot tell.',
    '- where: where on the part the defect is (for example "bend radius next to the mounting hole"). Empty string if no defect.',
    '- size: only if a ruler, scale or known feature makes it measurable, otherwise exactly "not measurable from photo".',
    '- count: how many defective parts are visible, or null.',
    '- partNo, lotNo, qty, supplier: only if printed on a label in the photo, copied exactly as printed; otherwise null.',
    '- observation: one or two plain sentences on what is visible. No root cause, no blame, no guesses about how it happened.',
    '- confidence: how sure you are.',
    'Then: defect = the main defect across all photos; summary = two sentences for the 8D problem description;',
    'matchesComplaint = whether the photos show the defect the customer describes; matchReason = one sentence why.',
    'Never invent numbers or text that is not visible. If a label is blurred, say so in observation and leave the fields null.',
    correction ? `\nThe quality engineer reviewed your previous answer and says: "${correction.slice(0, 1000)}". Take this into account.` : '',
  ].join('\n');
}

const asDefect = (v: unknown): Defect => (DEFECTS as readonly string[]).includes(String(v)) ? (v as Defect) : 'unclear';
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const strOrNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const intOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

/** Turns Gemini's JSON into findings, and adds the deterministic cross-checks against the complaint text. */
export function toFindings(raw: unknown, issue: { key: string; summary: string; description: string }, files: string[], model: string, now = new Date()): Findings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const photos: PhotoFinding[] = (Array.isArray(r.photos) ? r.photos : []).slice(0, files.length).map((p: Record<string, unknown>, i) => ({
    file: files[(intOrNull(p.index) ?? i + 1) - 1] ?? files[i] ?? `photo ${i + 1}`,
    shows: (['label', 'part', 'packaging', 'equipment', 'other'].includes(String(p.shows)) ? p.shows : 'other') as PhotoFinding['shows'],
    defect: asDefect(p.defect),
    where: str(p.where),
    size: str(p.size) || 'not measurable from photo',
    count: intOrNull(p.count),
    label: { partNo: strOrNull(p.partNo), lotNo: strOrNull(p.lotNo), qty: intOrNull(p.qty), supplier: strOrNull(p.supplier) },
    observation: str(p.observation),
    confidence: (['high', 'medium', 'low'].includes(String(p.confidence)) ? p.confidence : 'low') as PhotoFinding['confidence'],
  }));
  const f: Findings = {
    issueKey: issue.key, photos, defect: asDefect(r.defect), summary: str(r.summary),
    matchesComplaint: (['yes', 'no', 'unclear'].includes(String(r.matchesComplaint)) ? r.matchesComplaint : 'unclear') as Findings['matchesComplaint'],
    matchReason: str(r.matchReason), checks: [], model, at: now.toISOString(),
  };
  f.checks = crossChecks(f, `${issue.summary}\n${issue.description}`);
  return f;
}

/** Deterministic checks: lot and part numbers read from labels against those written in the complaint. */
export function crossChecks(f: Findings, complaintText: string): string[] {
  const out: string[] = [];
  const textLots = new Set((complaintText.match(/\bL\d{3,6}\b/gi) ?? []).map((x) => x.toUpperCase()));
  for (const p of f.photos) {
    const lot = p.label.lotNo?.toUpperCase().replace(/^LOT\s*/, '');
    if (lot && textLots.size && !textLots.has(lot)) out.push(`The label in ${p.file} shows lot ${lot}, but the complaint mentions ${[...textLots].join(', ')}.`);
    if (lot && textLots.has(lot)) out.push(`Lot ${lot} on the label in ${p.file} matches the complaint.`);
    const part = p.label.partNo;
    if (part && !complaintText.toUpperCase().includes(part.toUpperCase())) out.push(`The label in ${p.file} shows part ${part}, which the complaint text does not mention.`);
  }
  if (f.matchesComplaint === 'no') out.push(`The photos may not show what the customer describes: ${f.matchReason}`);
  if (!f.photos.some((p) => p.shows === 'part')) out.push('No photo shows the part itself. Ask the customer for a close-up of a defective part.');
  return [...new Set(out)];
}

const cell = (s: string) => s.replace(/\|/g, '/').replace(/\n/g, ' ');

/** Markdown shown in the agent session (Rovo chat). */
export function findingsMarkdown(f: Findings): string {
  const lines = [
    `## Photo inspection: ${f.issueKey}`,
    `**Main finding:** ${DEFECT_WORD[f.defect]}. ${f.summary}`,
    '',
    '| Photo | Shows | Finding | Where | Size | Confidence |',
    '|---|---|---|---|---|---|',
    ...f.photos.map((p) => `| ${cell(p.file)} | ${p.shows} | ${cell(DEFECT_WORD[p.defect])}${p.count !== null ? ` (${p.count} pcs)` : ''} | ${cell(p.where || '-')} | ${cell(p.size)} | ${p.confidence} |`),
    '',
  ];
  const labels = f.photos.filter((p) => p.label.partNo || p.label.lotNo || p.label.qty !== null);
  if (labels.length) {
    lines.push('**Read from labels:**');
    for (const p of labels) lines.push(`- ${p.file}: ${[p.label.partNo && `part ${p.label.partNo}`, p.label.lotNo && `lot ${p.label.lotNo}`, p.label.qty !== null && `${p.label.qty} pcs`, p.label.supplier && `supplier ${p.label.supplier}`].filter(Boolean).join(', ')}`);
    lines.push('');
  }
  lines.push(`**Matches the complaint:** ${f.matchesComplaint}${f.matchReason ? `. ${f.matchReason}` : ''}`);
  if (f.checks.length) { lines.push('', '**Checks:**', ...f.checks.map((c) => `- ${c}`)); }
  lines.push('', '<details><summary>What each photo shows</summary>', '', ...f.photos.map((p) => `- **${p.file}:** ${p.observation}`), '', '</details>');
  lines.push('', `_Read by ${f.model}. Describes only what is visible; root cause stays with the team._`);
  return lines.join('\n');
}

/** Plain text for the internal note on the ticket. */
export function findingsNote(f: Findings, approvedBy: string): string {
  return [
    `Photo inspection (Nexura Photo Inspector), approved by ${approvedBy}`,
    `Main finding: ${DEFECT_WORD[f.defect]}. ${f.summary}`,
    ...f.photos.map((p) => `- ${p.file}: ${DEFECT_WORD[p.defect]}${p.where ? ` at ${p.where}` : ''}${p.size !== 'not measurable from photo' ? `, ${p.size}` : ''}${p.count !== null ? `, ${p.count} pcs visible` : ''}. ${p.observation}`),
    `Matches the complaint: ${f.matchesComplaint}. ${f.matchReason}`,
    ...f.checks.map((c) => `Check: ${c}`),
    `Read by ${f.model} from the photos only. Root cause is not stated.`,
  ].join('\n');
}

export const isApproval = (text: string) => /^\s*(yes|y|yep|ok|okay|approve|approved|post|post it|confirm|confirmed|go|go ahead|looks good|lgtm)\b/i.test(text);
export const isRefusal = (text: string) => /^\s*(no|n|cancel|stop|don'?t|do not|discard)\b/i.test(text);
