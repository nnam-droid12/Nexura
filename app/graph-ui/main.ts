/**
 * "Why did this break?": Custom UI graph view (opened as a modal from the panel / inbox).
 * Plain TypeScript + SVG, themed with Atlassian design tokens.
 */
import { invoke, view } from '@forge/bridge';
import type { GraphData, GraphNode } from '../src/resolvers/graph';

const W = 210;
const H = 74;
const GAP_X = 70;
const GAP_Y = 34;

/** CSP-safe stagger: delays become classes (dl-N = N × 50 ms) instead of inline styles. */
const dl = (seconds: number) => `dl-${Math.min(80, Math.round(seconds * 20))}`;

const KIND_LABEL: Record<GraphNode['kind'], string> = {
  customer: 'Customer', promise: 'Promise', ticket: 'Support ticket', work: 'Work item', epic: 'Epic', version: 'Release', goal: 'Company goal', change: 'Plan change', sibling: 'Also affected',
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

interface Placed extends GraphNode { x: number; y: number }

/** Column layout: the main chain left→right; children of the tail stack in the next column; ripple fans out last. */
function layout(g: GraphData): Placed[] {
  const pos = new Map<string, { col: number; row: number }>();
  const chainKinds: GraphNode['kind'][] = ['customer', 'promise', 'ticket', 'work'];
  let col = 0;
  for (const k of chainKinds) {
    for (const n of g.nodes.filter((x) => x.kind === k)) pos.set(n.id, { col: col++, row: 0 });
  }
  const childCol = col;
  let row = 0;
  for (const n of g.nodes.filter((x) => x.kind === 'epic')) pos.set(n.id, { col: childCol, row: row++ });
  for (const n of g.nodes.filter((x) => x.kind === 'version')) pos.set(n.id, { col: childCol, row: row++ });
  const goals = g.nodes.filter((x) => x.kind === 'goal');
  goals.forEach((n, i) => pos.set(n.id, { col: childCol + 1, row: i }));
  const sibCol = goals.length ? childCol + 2 : childCol + 1;
  const sibs = g.nodes.filter((x) => x.kind === 'sibling');
  sibs.forEach((n, i) => pos.set(n.id, { col: sibCol, row: i - Math.floor((sibs.length - 1) / 2) }));
  const change = g.nodes.find((x) => x.kind === 'change');
  if (change) {
    const target = g.edges.find((e) => e.from === change.id)?.to;
    const tp = target ? pos.get(target) : undefined;
    pos.set(change.id, { col: tp?.col ?? childCol, row: (tp?.row ?? 0) - 1.25 });
  }
  const minRow = Math.min(...[...pos.values()].map((p) => p.row));
  return g.nodes.map((n) => {
    const p = pos.get(n.id) ?? { col: 0, row: 0 };
    return { ...n, x: 24 + p.col * (W + GAP_X), y: 24 + (p.row - minRow) * (H + GAP_Y) };
  });
}

function wrap(text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max) { if (cur) lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
    if (lines.length === 2) break;
  }
  if (lines.length < 2 && cur) lines.push(cur);
  if (lines.length === 2 && words.join(' ').length > lines.join(' ').length) lines[1] = lines[1]!.replace(/.{0,1}$/, '…');
  return lines;
}

function render(root: HTMLElement, g: GraphData) {
  root.innerHTML = '';
  const header = el('div', { class: 'header' });
  header.append(
    el('span', { class: `lozenge ${g.state}` }, g.stateLabel),
    el('span', { class: 'reason' }, g.reason),
  );
  if (g.ripple > 1) header.append(el('span', { class: 'ripple-count' }, `This change broke ${g.ripple} promises`));
  root.append(header);

  const placed = layout(g);
  const byId = new Map(placed.map((n) => [n.id, n]));
  const width = Math.max(...placed.map((n) => n.x + W)) + 24;
  const height = Math.max(...placed.map((n) => n.y + H)) + 24;
  const s = svg('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', role: 'img', 'aria-label': 'Dependency chain for this promise' });
  const defs = svg('defs');
  const marker = svg('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  marker.append(svg('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead' }));
  const markerB = svg('marker', { id: 'arrow-broken', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  markerB.append(svg('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead broken' }));
  defs.append(marker, markerB);
  s.append(defs);

  // Edges
  g.edges.forEach((e, i) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return;
    const vertical = Math.abs(a.x - b.x) < 5;
    const [x1, y1] = vertical ? [a.x + W / 2, a.y + (a.y < b.y ? H : 0)] : [a.x + W, a.y + H / 2];
    const [x2, y2] = vertical ? [b.x + W / 2, b.y + (a.y < b.y ? 0 : H)] : [b.x, b.y + H / 2];
    const mx = (x1 + x2) / 2;
    const d = vertical ? `M${x1},${y1} L${x2},${y2}` : `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
    const path = svg('path', { d, class: `edge${e.broken ? ' broken' : ''} ${dl(0.15 * i)}`, 'marker-end': `url(#${e.broken ? 'arrow-broken' : 'arrow'})` });
    s.append(path);
    if (e.label) {
      const t = svg('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6, class: 'edge-label', 'text-anchor': 'middle' });
      t.textContent = e.label;
      s.append(t);
    }
  });

  // Ripple from the changed node
  const changed = placed.find((n) => n.kind !== 'change' && n.changed) ?? placed.find((n) => n.kind === 'change');
  if (changed && (g.state === 'broken' || g.state === 'at_risk')) {
    for (let i = 0; i < 3; i++) {
      s.append(svg('circle', { cx: changed.x + W / 2, cy: changed.y + H / 2, r: 30, class: `ripple ${dl(0.9 + i * 0.6)}` }));
    }
  }

  // Nodes
  placed.forEach((n, i) => {
    const grp = svg('g', { class: `node ${n.kind}${n.changed ? ' changed' : ''}${n.state ? ` st-${n.state}` : ''} ${dl(0.08 * i)}`, transform: `translate(${n.x},${n.y})`, tabindex: n.url ? 0 : -1 });
    grp.append(svg('rect', { width: W, height: H, rx: 8, ry: 8 }));
    const kind = svg('text', { x: 12, y: 18, class: 'kind' });
    kind.textContent = KIND_LABEL[n.kind].toUpperCase();
    grp.append(kind);
    const title = svg('text', { x: 12, y: 38, class: 'title' });
    title.textContent = n.title.length > 30 ? n.title.slice(0, 29) + '…' : n.title;
    grp.append(title);
    const sub = wrap(n.subtitle ?? '', 34);
    sub.forEach((line, li) => {
      const t = svg('text', { x: 12, y: 54 + li * 13, class: 'sub' });
      t.textContent = line;
      grp.append(t);
    });
    const tip = svg('title');
    tip.textContent = `${KIND_LABEL[n.kind]}: ${n.title}${n.subtitle ? ` · ${n.subtitle}` : ''}`;
    grp.append(tip);
    if (n.url) {
      grp.addEventListener('click', () => { void import('@forge/bridge').then((b) => b.router.open(n.url!)); });
      grp.addEventListener('keydown', (ev) => { if ((ev as KeyboardEvent).key === 'Enter') void import('@forge/bridge').then((b) => b.router.open(n.url!)); });
    }
    s.append(grp);
  });

  const canvas = el('div', { class: 'canvas' });
  canvas.append(s);
  root.append(canvas);

  const foot = el('div', { class: 'footer' });
  foot.append(el('span', {}, g.source === 'teamwork-graph' ? 'Read live from the Teamwork Graph and Jira, as you. Click a node to open it.' : 'Read live from Jira as you. Click a node to open it.'));
  root.append(foot);
}

async function main() {
  const root = document.getElementById('root')!;
  try { await view.theme.enable(); } catch { /* theming optional */ }
  try {
    const ctx = (await view.getContext()) as { extension?: { modal?: { promiseId?: string } } };
    const promiseId = ctx.extension?.modal?.promiseId;
    // Inside a UI Kit <Frame> there is no modal context: the resolver falls back to the user's selection.
    const g = (await invoke('graph.get', promiseId ? { promiseId } : {})) as GraphData;
    render(root, g);
  } catch (e) {
    root.innerHTML = '';
    root.append(el('div', { class: 'error' }, `Could not load the dependency chain: ${e instanceof Error ? e.message : String(e)}`));
  }
}

void main();
