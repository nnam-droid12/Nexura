/**
 * Publish the quality register into Jira Service Management Assets, so parts, lots, coils,
 * lines, shipments and customer plants are real, linked Assets objects (visible to everyone
 * in Jira), while Nexura's SQL mirror keeps triggers fast.
 *
 * Runs as the signed-in admin (asUser): Assets authorises with that user's own roles.
 * Idempotent: schema, types and attributes are found by name before being created; objects
 * are upserted by label (AQL) so a re-run updates instead of duplicating.
 */
import type { QCustomer, QLot, QPart, QShipment, QStock } from '@nexura/core';
import { kvs } from '@forge/kvs';
import { assetsCall, assetsWorkspaceId } from '../adapters/assets';

export const SCHEMA = { name: 'Nexura Quality', key: 'NXQ', description: 'Traceability register for quality escapes: customers, plants, parts, production lines, raw-material lots, production lots and shipments. Maintained by Nexura.' };

type AttrSpec = { name: string; kind: 'text' | 'int' | 'bool' | 'datetime' | 'ref'; ref?: string; multi?: boolean };
type TypeSpec = { name: string; icon: string[]; description: string; attrs: AttrSpec[] };

/** Order matters: referenced types first. "Name" is the built-in label attribute. */
export const TYPES: TypeSpec[] = [
  { name: 'Customer', icon: ['Organization', 'Company', 'Building'], description: 'OEM customer and its customer-specific requirements (CSR).', attrs: [
    { name: 'Containment hours', kind: 'int' }, { name: 'Interim 8D working days', kind: 'int' }, { name: 'Final 8D days', kind: 'int' },
    { name: 'PPM green max', kind: 'int' }, { name: 'PPM yellow max', kind: 'int' }, { name: 'PPM window days', kind: 'int' }, { name: 'Email domains', kind: 'text' },
  ] },
  { name: 'Customer Plant', icon: ['Factory', 'Building', 'Location'], description: 'A customer assembly plant that receives our parts.', attrs: [{ name: 'Customer', kind: 'ref', ref: 'Customer' }] },
  { name: 'Production Line', icon: ['Factory', 'Server', 'Building'], description: 'A press line in our plant.', attrs: [] },
  { name: 'Part', icon: ['Component', 'Hardware', 'Box'], description: 'A part we make (our part number is the label).', attrs: [
    { name: 'Description', kind: 'text' }, { name: 'Customer part number', kind: 'text' }, { name: 'Customer', kind: 'ref', ref: 'Customer' },
    { name: 'Line', kind: 'ref', ref: 'Production Line' }, { name: 'Tool', kind: 'text' }, { name: 'Safety characteristic', kind: 'bool' },
  ] },
  { name: 'Raw Material Lot', icon: ['Box', 'Package', 'Hardware'], description: 'A coil, heat or resin batch consumed by production lots.', attrs: [] },
  { name: 'Production Lot', icon: ['Package', 'Box', 'Hardware'], description: 'A lot of finished parts.', attrs: [
    { name: 'Part', kind: 'ref', ref: 'Part' }, { name: 'Line', kind: 'ref', ref: 'Production Line' }, { name: 'Tool', kind: 'text' },
    { name: 'Produced at', kind: 'datetime' }, { name: 'Quantity', kind: 'int' }, { name: 'Raw material', kind: 'ref', ref: 'Raw Material Lot', multi: true }, { name: 'Lot status', kind: 'text' },
  ] },
  { name: 'Shipment', icon: ['Truck', 'Delivery', 'Package'], description: 'An advance shipping notice (ASN): a lot shipped to a customer plant.', attrs: [
    { name: 'Lot', kind: 'ref', ref: 'Production Lot' }, { name: 'Plant', kind: 'ref', ref: 'Customer Plant' }, { name: 'Quantity', kind: 'int' },
    { name: 'Shipped at', kind: 'datetime' }, { name: 'Shipment status', kind: 'text' }, { name: 'ETA', kind: 'datetime' },
  ] },
  { name: 'Stock', icon: ['Box', 'Package', 'Storage'], description: 'Finished goods of a lot held at one of our locations.', attrs: [
    { name: 'Lot', kind: 'ref', ref: 'Production Lot' }, { name: 'Location', kind: 'text' }, { name: 'Quantity', kind: 'int' },
  ] },
];

// Assets attribute type codes: type 0 = default (defaultTypeId: 0 text, 1 integer, 2 boolean, 6 datetime); type 1 = object reference.
const DEFAULT_TYPE: Record<string, number> = { text: 0, int: 1, bool: 2, datetime: 6 };

interface Ctx { who: 'user' | 'app'; ws: string; schemaId: string; typeIds: Map<string, string>; attrIds: Map<string, Map<string, string>>; labelAttr: Map<string, string>; refType?: string; log: string[] }

const call = (ctx: Pick<Ctx, 'ws' | 'who'>, path: string, init?: { method?: string; body?: unknown }) => assetsCall(ctx.who, ctx.ws, path, init);

async function findSchema(ws: string, who: 'user' | 'app'): Promise<string | null> {
  const r = await assetsCall(who, ws, 'objectschema/list?maxResults=200');
  const vals = (r.json as { values?: { id: string; objectSchemaKey: string }[] })?.values ?? [];
  return vals.find((s) => s.objectSchemaKey === SCHEMA.key)?.id ?? null;
}

async function iconId(ctx: Ctx, wanted: string[]): Promise<string> {
  const r = await call(ctx, 'icon/global');
  const icons = (Array.isArray(r.json) ? r.json : []) as { id: string; name: string }[];
  for (const w of wanted) {
    const hit = icons.find((i) => i.name.toLowerCase() === w.toLowerCase()) ?? icons.find((i) => i.name.toLowerCase().includes(w.toLowerCase()));
    if (hit) return String(hit.id);
  }
  return String(icons[0]?.id ?? '1');
}

async function referenceTypeId(ctx: Ctx): Promise<string> {
  if (ctx.refType) return ctx.refType;
  const r = await call(ctx, `config/referencetype?schemaId=${encodeURIComponent(ctx.schemaId)}`);
  const vals = (Array.isArray(r.json) ? r.json : ((r.json as { values?: unknown[] })?.values ?? [])) as { id: string; name: string }[];
  ctx.refType = String((vals.find((v) => /reference|link/i.test(v.name)) ?? vals[0])?.id ?? '1');
  return ctx.refType;
}

async function loadTypes(ctx: Ctx): Promise<void> {
  const r = await call(ctx, `objectschema/${ctx.schemaId}/objecttypes/flat`);
  const vals = (Array.isArray(r.json) ? r.json : []) as { id: string; name: string }[];
  for (const t of vals) ctx.typeIds.set(t.name, String(t.id));
}

async function loadAttrs(ctx: Ctx, typeName: string): Promise<Map<string, string>> {
  const id = ctx.typeIds.get(typeName)!;
  const r = await call(ctx, `objecttype/${id}/attributes`);
  const vals = (Array.isArray(r.json) ? r.json : []) as { id: string; name: string; label?: boolean }[];
  const m = new Map(vals.map((a) => [a.name, String(a.id)]));
  const label = vals.find((a) => a.label) ?? vals.find((a) => a.name === 'Name');
  if (label) ctx.labelAttr.set(typeName, String(label.id));
  ctx.attrIds.set(typeName, m);
  return m;
}

/** Create (or find) the schema, object types and attributes. */
export async function ensureAssetsModel(who: 'user' | 'app' = 'user'): Promise<Ctx> {
  const w = await assetsWorkspaceId(who);
  if (!w.workspaceId) throw new Error(`Assets is not available on this site (workspace lookup returned ${w.status}).`);
  const ctx: Ctx = { who, ws: w.workspaceId, schemaId: '', typeIds: new Map(), attrIds: new Map(), labelAttr: new Map(), log: [] };
  let schemaId = await findSchema(ctx.ws, who);
  if (!schemaId) {
    const r = await call(ctx, 'objectschema/create', { method: 'POST', body: { name: SCHEMA.name, objectSchemaKey: SCHEMA.key, description: SCHEMA.description } });
    schemaId = (r.json as { id?: string })?.id ?? null;
    if (!schemaId) throw new Error(`Could not create the Assets schema (${r.status}): ${r.text ?? JSON.stringify(r.json).slice(0, 200)}`);
    ctx.log.push(`Created schema ${SCHEMA.name} (${SCHEMA.key}).`);
  }
  ctx.schemaId = schemaId;
  await loadTypes(ctx);
  for (const t of TYPES) {
    if (!ctx.typeIds.has(t.name)) {
      const r = await call(ctx, 'objecttype/create', { method: 'POST', body: { name: t.name, description: t.description, iconId: await iconId(ctx, t.icon), objectSchemaId: ctx.schemaId } });
      const id = (r.json as { id?: string })?.id;
      if (!id) throw new Error(`Could not create object type ${t.name} (${r.status}): ${r.text ?? JSON.stringify(r.json).slice(0, 200)}`);
      ctx.typeIds.set(t.name, String(id));
      ctx.log.push(`Created object type ${t.name}.`);
    }
    const have = await loadAttrs(ctx, t.name);
    for (const a of t.attrs) {
      if (have.has(a.name)) continue;
      const body = a.kind === 'ref'
        ? { name: a.name, type: 1, typeValue: ctx.typeIds.get(a.ref!), additionalValue: await referenceTypeId(ctx), ...(a.multi ? { maximumCardinality: -1 } : {}) }
        : { name: a.name, type: 0, defaultTypeId: DEFAULT_TYPE[a.kind] };
      const r = await call(ctx, `objecttypeattribute/${ctx.typeIds.get(t.name)}`, { method: 'POST', body });
      if (r.status >= 300) ctx.log.push(`Attribute ${t.name}.${a.name} failed (${r.status}): ${r.text ?? JSON.stringify(r.json).slice(0, 160)}`);
    }
    await loadAttrs(ctx, t.name);
  }
  return ctx;
}

interface ObjRef { id: string; objectKey: string }

async function findByLabel(ctx: Ctx, typeName: string, label: string): Promise<ObjRef | null> {
  const ql = `objectType = "${typeName}" AND Name = "${label.replace(/"/g, '\\"')}"`;
  const r = await call(ctx, 'object/aql?maxResults=1', { method: 'POST', body: { qlQuery: `objectSchemaId = ${ctx.schemaId} AND ${ql}` } });
  const v = ((r.json as { values?: { id: string; objectKey: string }[] })?.values ?? [])[0];
  return v ? { id: String(v.id), objectKey: v.objectKey } : null;
}

type Val = string | number | boolean | null | undefined | ObjRef | ObjRef[];

async function upsertObject(ctx: Ctx, typeName: string, label: string, values: Record<string, Val>, cache: Map<string, ObjRef>): Promise<ObjRef | null> {
  const cacheKey = `${typeName}|${label}`;
  const attrs = ctx.attrIds.get(typeName)!;
  const attributes = [{ objectTypeAttributeId: ctx.labelAttr.get(typeName)!, objectAttributeValues: [{ value: label }] }];
  for (const [name, v] of Object.entries(values)) {
    const id = attrs.get(name);
    if (!id || v === undefined || v === null) continue;
    const list = Array.isArray(v) ? v : [v];
    if (!list.length) continue;
    attributes.push({ objectTypeAttributeId: id, objectAttributeValues: list.map((x) => ({ value: typeof x === 'object' ? (x as ObjRef).objectKey : String(x) })) });
  }
  const existing = cache.get(cacheKey) ?? (await findByLabel(ctx, typeName, label));
  const body = { objectTypeId: ctx.typeIds.get(typeName), attributes };
  const r = existing
    ? await call(ctx, `object/${existing.id}`, { method: 'PUT', body })
    : await call(ctx, 'object/create', { method: 'POST', body });
  const j = r.json as { id?: string; objectKey?: string } | undefined;
  if (r.status >= 300 || !j?.id) {
    ctx.log.push(`${typeName} ${label} failed (${r.status}): ${r.text ?? JSON.stringify(r.json).slice(0, 160)}`);
    return existing ?? null;
  }
  const ref = { id: String(j.id), objectKey: String(j.objectKey) };
  cache.set(cacheKey, ref);
  return ref;
}

export interface PublishResult { schemaKey: string; objects: number; log: string[]; schemaUrlPath: string }

export const PHASES = ['model', 'customers', 'parts', 'lots', 'shipments'] as const;
export type Phase = (typeof PHASES)[number];

const REFS_KEY = 'nexura:assets:refs';

/**
 * Publish one phase of a register into Assets. The UI calls the phases in order so each
 * call stays well inside the resolver time limit. Object references are cached between phases.
 */
export async function publishPhase(phase: Phase, reg: { customers: QCustomer[]; parts: QPart[]; lots: QLot[]; shipments: QShipment[]; stock: QStock[] }, who: 'user' | 'app' = 'user'): Promise<PublishResult> {
  const ctx = await ensureAssetsModel(who);
  const base = { schemaKey: SCHEMA.key, schemaUrlPath: `/jira/servicedesk/assets/object-schema/${ctx.schemaId}` };
  if (phase === 'model') return { ...base, objects: 0, log: ctx.log };
  const stored = ((await kvs.get(REFS_KEY)) as Record<string, ObjRef> | undefined) ?? {};
  const cache = new Map<string, ObjRef>(Object.entries(stored));
  const get = (type: string, label: string | undefined) => (label ? cache.get(`${type}|${label}`) : undefined);
  let n = 0;
  const up = async (type: string, label: string, vals: Record<string, Val>) => { const r = await upsertObject(ctx, type, label, vals, cache); if (r) n++; return r; };

  if (phase === 'customers') {
    for (const c of reg.customers) {
      const r = await up('Customer', c.name, {
        'Containment hours': c.csr.containmentHours, 'Interim 8D working days': c.csr.interimWorkingDays, 'Final 8D days': c.csr.finalDays,
        'PPM green max': c.csr.ppmGreenMax, 'PPM yellow max': c.csr.ppmYellowMax, 'PPM window days': c.csr.ppmWindowDays, 'Email domains': c.emailDomains.join(', '),
      });
      for (const p of c.plants) await up('Customer Plant', p, { Customer: r ?? undefined });
    }
  }
  if (phase === 'parts') {
    for (const line of new Set([...reg.parts.map((p) => p.line), ...reg.lots.map((l) => l.line)].filter(Boolean) as string[])) await up('Production Line', line, {});
    const custName = (id?: string) => reg.customers.find((c) => c.id === id)?.name;
    for (const p of reg.parts) {
      const [custId, cpn] = Object.entries(p.customerPartNos ?? {})[0] ?? [];
      await up('Part', p.partNo, {
        Description: p.name, 'Customer part number': cpn, Customer: get('Customer', custName(custId)),
        Line: get('Production Line', p.line), Tool: p.tool, 'Safety characteristic': !!p.safety,
      });
    }
    for (const m of new Set(reg.lots.flatMap((l) => l.materialLots ?? []))) await up('Raw Material Lot', m, {});
  }
  if (phase === 'lots') {
    for (const l of reg.lots) {
      await up('Production Lot', l.lotNo, {
        Part: get('Part', l.partNo), Line: get('Production Line', l.line), Tool: l.tool, 'Produced at': l.producedAt, Quantity: l.qty,
        'Raw material': (l.materialLots ?? []).map((m) => get('Raw Material Lot', m)).filter((x): x is ObjRef => !!x), 'Lot status': l.status ?? 'released',
      });
    }
  }
  if (phase === 'shipments') {
    const lotNos = new Set(reg.lots.map((l) => l.lotNo));
    for (const s of reg.shipments) {
      if (!lotNos.has(s.lotNo)) continue; // bulk volume history stays in Nexura's mirror only
      await up('Shipment', s.asn, {
        Lot: get('Production Lot', s.lotNo), Plant: get('Customer Plant', s.plant), Quantity: s.qty,
        'Shipped at': s.shippedAt, 'Shipment status': s.status === 'in_transit' ? 'In transit' : 'Delivered', ETA: s.eta,
      });
    }
    for (const st of reg.stock) {
      if (!st.qty) continue;
      await up('Stock', `${st.lotNo} @ ${st.location}`, { Lot: get('Production Lot', st.lotNo), Location: st.location, Quantity: st.qty });
    }
  }
  await kvs.set(REFS_KEY, Object.fromEntries(cache));
  return { ...base, objects: n, log: ctx.log };
}
