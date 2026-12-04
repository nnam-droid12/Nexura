/**
 * The escape map: complaint -> raw material -> suspect lots -> where the parts are now.
 * Lots and shipments come from Nexura's register; company goals come from the Teamwork Graph,
 * read as the viewing user.
 */
import { goalContext } from '../service/goals';
import { currentAnalysis } from '../service/escape';
import { noteLinks } from '../service/speak';

export type NodeKind = 'goal' | 'related' | 'complaint' | 'material' | 'lot' | 'stock' | 'transit' | 'plant';
export interface GraphNode { id: string; kind: NodeKind; title: string; subtitle: string; url?: string; alert?: boolean }
export interface GraphEdge { from: string; to: string; label?: string; alert?: boolean }
export interface GraphData { title: string; summary: string; nodes: GraphNode[]; edges: GraphEdge[]; fromTeamworkGraph: boolean; people: string[] }

const n = (x: number) => x.toLocaleString('en-GB');

export async function buildGraph(issueKey: string, cloudId?: string): Promise<GraphData> {
  const cur = await currentAnalysis(issueKey);
  if (!cur?.analysis.escape) throw new Error('This ticket has no traced quality escape yet.');
  const { analysis: a, world } = cur;
  const e = a.escape!;
  const { site } = await noteLinks();
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const customer = (id: string) => world.customers.find((c) => c.id === id)?.name ?? id;

  nodes.push({ id: 'complaint', kind: 'complaint', title: issueKey, subtitle: `${customer(e.customerId)}: ${e.defectQty ?? '?'} pcs of ${e.partNo}`, ...(site ? { url: `${site}/browse/${issueKey}` } : {}) });

  const ex = a.exposure;
  const reported = ex?.suspects.find((s) => s.reasons.includes('reported'));
  for (const s of ex?.suspects ?? []) {
    const id = `lot:${s.lot.lotNo}`;
    const isReported = s.reasons.includes('reported');
    nodes.push({ id, kind: 'lot', title: `Lot ${s.lot.lotNo}`, subtitle: `${s.lot.partNo}, ${n(s.lot.qty)} pcs${isReported ? ', reported' : ''}`, alert: isReported });
    if (isReported) edges.push({ from: 'complaint', to: id, label: 'reported', alert: true });
    const shared = isReported ? (s.lot.materialLots ?? []).filter((m) => ex!.suspects.some((x) => x.viaMaterial?.includes(m))) : s.viaMaterial ?? [];
    for (const m of shared) {
      const mid = `mat:${m}`;
      if (!nodes.some((x) => x.id === mid)) nodes.push({ id: mid, kind: 'material', title: m, subtitle: 'used to make these lots' });
      edges.push({ from: mid, to: id });
    }
    if (!isReported && !shared.length && reported) edges.push({ from: `lot:${reported.lot.lotNo}`, to: id, label: 'same line' });
  }
  for (const s of ex?.warehouse ?? []) {
    const id = `stock:${s.location}:${s.lotNo}`;
    nodes.push({ id, kind: 'stock', title: s.location, subtitle: `${n(s.qty)} pcs: quarantine` });
    edges.push({ from: `lot:${s.lotNo}`, to: id });
  }
  for (const s of ex?.inTransit ?? []) {
    nodes.push({ id: `asn:${s.asn}`, kind: 'transit', title: s.asn, subtitle: `${n(s.qty)} pcs to ${s.plant}: stop`, alert: true });
    edges.push({ from: `lot:${s.lotNo}`, to: `asn:${s.asn}`, alert: true });
  }
  for (const p of ex?.byPlant ?? []) {
    const id = `plant:${p.customerId}:${p.plant}`;
    nodes.push({ id, kind: 'plant', title: `${customer(p.customerId)}`, subtitle: `${p.plant}, ${n(p.qty)} pcs: sort` });
    for (const l of p.lotNos) edges.push({ from: `lot:${l}`, to: id });
  }

  const twg = await goalContext(issueKey, cloudId);
  for (const g of twg.goals.slice(0, 3)) {
    nodes.push({ id: `goal:${g.id}`, kind: 'goal', title: g.name, subtitle: g.related.length ? `company goal, ${g.related.length} other work items` : 'company goal', ...(g.url ? { url: g.url } : {}) });
    edges.push({ from: 'complaint', to: `goal:${g.id}`, label: 'puts at risk', alert: true });
    for (const o of g.related.slice(0, 4)) {
      const id = `rel:${o.key}`;
      if (nodes.some((x) => x.id === id)) continue;
      nodes.push({ id, kind: 'related', title: o.key, subtitle: `${o.isEscape ? 'quality escape' : 'work item'}, ${o.status ?? ''}`.replace(/, $/, ''), alert: o.isEscape && !o.done, ...(site ? { url: `${site}/browse/${o.key}` } : {}) });
      edges.push({ from: `goal:${g.id}`, to: id, label: 'same goal' });
    }
  }
  return {
    title: `${issueKey}: where the suspect parts are`,
    summary: ex ? `${n(ex.totals.atRisk)} pcs at risk in ${ex.suspects.length} lots` : 'No lot traced yet',
    nodes, edges, fromTeamworkGraph: twg.fromTeamworkGraph && twg.goals.length > 0, people: twg.people.map((p) => p.name),
  };
}
