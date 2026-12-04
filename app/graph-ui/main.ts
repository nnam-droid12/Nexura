/**
 * Escape map: Custom UI view opened from a quality escape.
 * Plain TypeScript + SVG, themed with Atlassian design tokens.
 */
import { invoke, view } from '@forge/bridge';
import type { GraphData, GraphNode } from '../src/resolvers/graph';

const W = 210;
const H = 66;
const GAP_X = 70;
const GAP_Y = 16;

/** CSP-safe stagger: delays become classes (dl-N = N × 50 ms) instead of inline styles. */
const dl = (seconds: number) => `dl-${Math.min(80, Math.round(seconds * 20))}`;

const KIND_LABEL: Record<GraphNode['kind'], string> = { goal: 'Company goal', related: 'Same goal', complaint: 'Complaint', material: 'Raw material', lot: 'Suspect lot', stock: 'Our warehouse', transit: 'In transit', plant: 'Delivered' };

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

/** Columns, left to right: complaint and goals, raw material, lots, places. */
const COLUMN: Record<GraphNode['kind'], number> = { complaint: 0, goal: 0, related: 0, material: 1, lot: 2, transit: 3, stock: 3, plant: 3 };

function layout(g: GraphData): Placed[] {
  // The complaint sits level with the reported lot, and raw material skips that row, so the red line stays visible.
  const reported = Math.max(0, g.nodes.filter((n) => n.kind === 'lot').findIndex((n) => n.alert));
  const rows = [reported, 0, 0, 0];
  return g.nodes.map((n) => {
    const col = COLUMN[n.kind];
    if (col === 1 && rows[1] === reported) rows[1]++;
    return { ...n, x: 24 + col * (W + GAP_X), y: 24 + rows[col]!++ * (H + GAP_Y) };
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
  header.append(el('strong', {}, g.title), el('span', { class: 'reason' }, g.summary));
  root.append(header);

  const placed = layout(g);
  const byId = new Map(placed.map((n) => [n.id, n]));
  const width = Math.max(...placed.map((n) => n.x + W)) + 24;
  const height = Math.max(...placed.map((n) => n.y + H)) + 24;
  const s = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, role: 'img', 'aria-label': 'Map of suspect lots and where their parts are' });
  const defs = svg('defs');
  const marker = svg('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  marker.append(svg('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead' }));
  const markerB = svg('marker', { id: 'arrow-alert', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  markerB.append(svg('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead alert' }));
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
    const path = svg('path', { d, class: `edge${e.alert ? ' alert' : ''} ${dl(0.15 * i)}`, 'marker-end': `url(#${e.alert ? 'arrow-alert' : 'arrow'})` });
    s.append(path);
    if (e.label && !vertical) { // vertical edges are too short for a label
      const t = svg('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6, class: 'edge-label', 'text-anchor': 'middle' });
      t.textContent = e.label;
      s.append(t);
    }
  });

  // Nodes
  placed.forEach((n, i) => {
    const grp = svg('g', { class: `node ${n.kind}${n.alert ? ' alert' : ''} ${dl(0.08 * i)}`, transform: `translate(${n.x},${n.y})`, tabindex: n.url ? 0 : -1 });
    grp.append(svg('rect', { width: W, height: H, rx: 8, ry: 8 }));
    const kind = svg('text', { x: 12, y: 17, class: 'kind' });
    kind.textContent = KIND_LABEL[n.kind].toUpperCase();
    grp.append(kind);
    const titles = wrap(n.title, 28);
    titles.forEach((line, li) => {
      const t = svg('text', { x: 12, y: 34 + li * 15, class: 'title' });
      t.textContent = line;
      grp.append(t);
    });
    const sub = titles.length > 1 ? [] : wrap(n.subtitle ?? '', 36);
    sub.forEach((line, li) => {
      const t = svg('text', { x: 12, y: 47 + li * 12, class: 'sub' });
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
  foot.append(el('span', {}, g.fromTeamworkGraph ? 'Lots and shipments: Nexura register. Goals, related work and people: Teamwork Graph. Red = act first.' : 'Lots and shipments: Nexura register. No company goal found for this complaint. Red = act first.'));
  if (g.people?.length) foot.append(el('span', { class: 'people' }, `On the containment tasks: ${g.people.join(', ')}`));
  root.append(foot);
}

async function main() {
  const root = document.getElementById('root')!;
  try { await view.theme.enable(); } catch { /* theming optional */ }
  try {
    const g = (await invoke('graph.get')) as GraphData;
    render(root, g);
  } catch (e) {
    root.innerHTML = '';
    root.append(el('div', { class: 'error' }, `Could not load the map: ${e instanceof Error ? e.message : String(e)}`));
  }
}

void main();
