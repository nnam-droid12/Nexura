/**
 * Line-stop countdown: when does the customer's assembly line run out of good parts, and
 * can good parts reach the plant first? No AI: the customer's own words ("one shift of stock",
 * "we use 1,200 a day") plus our shipments, stock and a few logistics settings.
 *
 * Ways good parts can reach the plant, earliest wins:
 *   - clean shipment: parts of this part number from non-suspect lots already on the way,
 *   - sort at the plant: a sort crew arrives and releases checked parts from the suspect stock,
 *   - ship clean stock: non-suspect stock in our warehouse, sent by truck,
 *   - make new parts: a production run plus the truck.
 * The customer's line consumes only on working days.
 */
import { addDays, civilInZone } from '../civil.js';
import { isWorkingDay, zonedInstant } from './calendar.js';
import { formatDuration } from './clocks.js';
import type { Exposure } from './trace.js';
import type { QEscape, QLot, QShipment, QStock, WorkCalendar } from './types.js';

const HOUR = 3_600_000;
const SHIFT_HOURS = 8;

export interface Logistics {
  /** Hours for a sort crew to reach a customer plant and start. */
  sortCrewHours: number;
  /** Parts one sort crew checks per hour. */
  sortRatePerHour: number;
  /** Truck time from our warehouse to the customer plant, hours. */
  transitHours: number;
  /** Hours to set up and run a fresh batch on our line. */
  productionHours: number;
}

export const DEFAULT_LOGISTICS: Logistics = { sortCrewHours: 4, sortRatePerHour: 300, transitHours: 6, productionHours: 16 };

export interface LineSupply {
  /** Parts the customer's line uses per hour of running. */
  usagePerHour?: number;
  /** Running hours of good stock left at the plant when the customer wrote. */
  coverHours?: number;
  /** The customer's words each number came from. */
  evidence: string[];
  /** When the cover was stated (a later reply); the complaint's time when absent. */
  asOf?: string;
}

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5, 'half a': 0.5, 'half an': 0.5 };
const num = (s: string) => WORDS[s.toLowerCase()] ?? Number(s.replace(/,/g, ''));
const UNIT_HOURS = (u: string) => (/^shift/i.test(u) ? SHIFT_HOURS : /^day/i.test(u) ? 24 : /^week/i.test(u) ? 24 * 5 : 1);
const N = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?|half an?|half|an?|one|two|three|four|five|six|seven|eight|nine|ten)`;
const UNIT = String.raw`(hours?|hrs?|shifts?|days?|weeks?)`;

/** Reads the customer's stock cover and usage from the complaint text. */
export function parseLineSupply(text: string, knownUsagePerHour?: number): LineSupply {
  const out: LineSupply = { evidence: [] };
  const usage = new RegExp(String.raw`(\d{1,3}(?:,\d{3})+|\d+)\s*(?:pcs|pieces|parts|units|[a-z]+s)?\s*(?:per|a|an|each|\/)\s*(hour|shift|day|week)\b`, 'i').exec(text);
  if (usage && !/\b(?:hours?|hrs?|shifts?|days?|weeks?)\s*(?:per|a|an|each|\/)\s*\w+$/i.test(usage[0]) && /\b(?:use|uses|using|usage|consum\w*|build|builds|run|runs|need|needs|demand|rate|call[- ]?off)\b/i.test(text.slice(Math.max(0, usage.index - 60), usage.index + usage[0].length + 20))) {
    out.usagePerHour = num(usage[1]!) / UNIT_HOURS(usage[2]!);
    out.evidence.push(usage[0].trim());
  }
  const cover = [
    new RegExp(String.raw`\b${N}\s+${UNIT}\s+(?:of\s+)?(?:good\s+|clean\s+|safe\s+)?(?:stock|cover|supply|inventory|parts)\b`, 'i'),
    new RegExp(String.raw`(?:stock|cover|supply|inventory|parts)\s+(?:for|to cover|lasts?|left for|that lasts?)\s+(?:about|around|only|just|another)?\s*${N}\s+(?:more\s+)?${UNIT}`, 'i'),
    new RegExp(String.raw`(?:line|production)\s+(?:will\s+)?(?:stop|stops|go(?:es)?\s+down)\s+in\s+(?:about|around|less than)?\s*${N}\s+${UNIT}`, 'i'),
    new RegExp(String.raw`(?:run|runs|running)\s+out\s+in\s+(?:about|around|less than)?\s*${N}\s+${UNIT}`, 'i'),
    new RegExp(String.raw`\b${N}\s+${UNIT}\s+(?:of\s+\w+\s+)?left\b`, 'i'),
  ];
  for (const re of cover) {
    const m = re.exec(text);
    if (m) { out.coverHours = num(m[1]!.trim()) * UNIT_HOURS(m[2]!); out.evidence.push(m[0].trim()); break; }
  }
  const rate = out.usagePerHour ?? knownUsagePerHour;
  if (out.coverHours === undefined && rate) {
    const good = /(\d{1,3}(?:,\d{3})+|\d+)\s+(?:good|clean|ok|certified)\s+(?:pcs|pieces|parts|units|[a-z]+s)\b/i.exec(text)
      ?? /(\d{1,3}(?:,\d{3})+|\d+)\s+(?:(?:good|clean|ok)\s+)?(?:pcs|pieces|parts|units|[a-z]+s)?\s*(?:left|remaining)\b/i.exec(text);
    if (good && !/^\d+\s*(?:hours?|hrs?|shifts?|days?|weeks?)\b/i.test(good[0])) { out.coverHours = num(good[1]!) / rate; out.evidence.push(good[0].trim()); }
  }
  return out;
}

/** A later message from the customer (an email reply on the complaint). */
export interface CustomerReply { at: string; text: string }

/**
 * The customer's latest word on their stock: the complaint, then each reply in order. A reply's
 * cover counts from when it was written; usage from any message carries forward.
 */
export function mergeLineSupply(complaint: string, replies: CustomerReply[] = []): LineSupply {
  let s = parseLineSupply(complaint);
  for (const r of [...replies].sort((a, b) => a.at.localeCompare(b.at))) {
    const p = parseLineSupply(r.text, s.usagePerHour);
    if (p.usagePerHour === undefined && p.coverHours === undefined) continue;
    s = {
      usagePerHour: p.usagePerHour ?? s.usagePerHour,
      coverHours: p.coverHours ?? s.coverHours,
      asOf: p.coverHours !== undefined ? r.at : s.asOf,
      evidence: p.coverHours !== undefined ? p.evidence : [...s.evidence, ...p.evidence],
    };
  }
  return s;
}

/** The instant `hours` of line running after `startIso`, skipping the customer's non-working days. */
export function addRunningHours(startIso: string, hours: number, cal: WorkCalendar): string {
  let t = Date.parse(startIso);
  let left = hours * HOUR;
  for (let guard = 0; guard < 3660 && left > 0; guard++) {
    const day = civilInZone(new Date(t).toISOString(), cal.timeZone);
    const dayEnd = Date.parse(zonedInstant(addDays(day, 1), 0, 0, 0, cal.timeZone));
    if (isWorkingDay(day, cal)) {
      const run = Math.min(left, dayEnd - t);
      t += run;
      left -= run;
      if (left <= 0) break;
    }
    t = dayEnd;
  }
  return new Date(t).toISOString();
}

export type SupplyKey = 'clean_shipment' | 'sort' | 'clean_stock' | 'new_production';

export interface SupplyOption {
  key: SupplyKey;
  label: string;
  readyAt: string;
  detail: string;
}

export type LineStopState = 'safe' | 'tight' | 'miss' | 'stopped' | 'unknown';

export interface LineStopPlan {
  state: LineStopState;
  plant: string;
  /** When the line runs out of good parts (or stopped). */
  runoutAt?: string;
  /** How the runout was worked out, for people. */
  basis?: string;
  usagePerHour?: number;
  options: SupplyOption[];
  /** The earliest option. */
  best?: SupplyOption;
  /** Runout minus the best option's arrival: positive = spare time. */
  marginMs?: number;
  /** Sort crews needed to keep up with the line. */
  crews?: number;
  headline: string;
  advice: string[];
  /** What to ask the customer when the countdown cannot be worked out. */
  question?: string;
}

const n = (x: number) => Math.round(x).toLocaleString('en-GB');
const TIGHT_MS = 4 * HOUR;

export function lineStopPlan(args: {
  escape: QEscape;
  customerName: string;
  supply: LineSupply;
  lineStopReported: boolean;
  exposure: Exposure | null;
  lots: QLot[];
  shipments: QShipment[];
  stock: QStock[];
  calendar: WorkCalendar;
  logistics?: Partial<Logistics>;
  now: string | Date;
}): LineStopPlan {
  const lg = { ...DEFAULT_LOGISTICS, ...args.logistics };
  const e = args.escape;
  const nowMs = typeof args.now === 'string' ? Date.parse(args.now) : args.now.getTime();
  const at = (h: number) => new Date(nowMs + h * HOUR).toISOString();
  const plant = e.plant ?? args.exposure?.byPlant.find((p) => p.customerId === e.customerId)?.plant ?? 'the customer plant';
  const where = `${args.customerName} ${plant}`;
  const suspectLots = new Set(args.exposure?.suspects.map((s) => s.lot.lotNo) ?? e.lotNos);
  const partOf = new Map(args.lots.map((l) => [l.lotNo, l]));
  const clean = (lotNo: string) => !suspectLots.has(lotNo) && partOf.get(lotNo)?.partNo === e.partNo && partOf.get(lotNo)?.status !== 'on_hold' && partOf.get(lotNo)?.status !== 'scrapped';

  const options: SupplyOption[] = [];
  const onTheWay = args.shipments
    .filter((s) => s.status === 'in_transit' && s.customerId === e.customerId && (!e.plant || s.plant === e.plant) && clean(s.lotNo) && s.eta)
    .sort((a, b) => a.eta!.localeCompare(b.eta!))[0];
  if (onTheWay) options.push({ key: 'clean_shipment', label: `Clean shipment ${onTheWay.asn} arrives`, readyAt: onTheWay.eta!, detail: `${n(onTheWay.qty)} pcs of lot ${onTheWay.lotNo}, not suspect, already on the way.` });

  const atPlant = args.exposure?.byPlant.find((p) => p.customerId === e.customerId && (!e.plant || p.plant === e.plant));
  if (atPlant && atPlant.qty > 0) {
    options.push({ key: 'sort', label: 'Sort crew releases checked parts', readyAt: at(lg.sortCrewHours + 1), detail: `A crew on site in ${lg.sortCrewHours} h sorts the ${n(atPlant.qty)} suspect pcs at ${plant} at about ${n(lg.sortRatePerHour)} pcs/h; the first checked box is ready an hour later.` });
  }

  const warehouse = args.stock.filter((s) => s.qty > 0 && clean(s.lotNo));
  const stockQty = warehouse.reduce((a, s) => a + s.qty, 0);
  if (stockQty > 0) options.push({ key: 'clean_stock', label: 'Clean stock from our warehouse', readyAt: at(lg.transitHours + 1), detail: `${n(stockQty)} pcs of lot${warehouse.length > 1 ? 's' : ''} ${[...new Set(warehouse.map((s) => s.lotNo))].join(', ')}: one hour to pick and load, ${lg.transitHours} h by truck.` });

  options.push({ key: 'new_production', label: 'Make new parts', readyAt: at(lg.productionHours + lg.transitHours), detail: `${lg.productionHours} h to run a fresh batch with a 100% check, then ${lg.transitHours} h by truck.` });
  options.sort((a, b) => a.readyAt.localeCompare(b.readyAt));
  const best = options[0]!;

  const usage = args.supply.usagePerHour;
  const crews = usage && options.some((o) => o.key === 'sort') ? Math.max(1, Math.ceil(usage / lg.sortRatePerHour)) : undefined;
  const crewNote = crews && crews > 1 ? ` The line uses about ${n(usage!)} pcs/h, so send ${crews} sort crews to keep up.` : '';

  let runoutAt: string | undefined;
  let basis: string | undefined;
  if (args.supply.coverHours !== undefined) {
    runoutAt = addRunningHours(args.supply.asOf ?? e.reportedAt, args.supply.coverHours, args.calendar);
    basis = `The customer wrote "${args.supply.evidence.join('", "')}": about ${formatDuration(args.supply.coverHours * HOUR)} of running, counted from their ${args.supply.asOf ? 'reply' : 'email'} on working days only.`;
  } else if (args.lineStopReported) {
    runoutAt = e.reportedAt;
    basis = 'The customer reports their line has already stopped.';
  }

  if (!runoutAt) {
    return {
      state: 'unknown', plant, options, best, usagePerHour: usage, crews,
      headline: `Nexura cannot tell yet when ${where} runs out of good parts.`,
      advice: [`If they ran out now, the earliest good parts would be: ${best.label.toLowerCase()} (${formatDuration(Date.parse(best.readyAt) - nowMs)} from now).`],
      question: `How much good stock of part ${e.partNo} does ${plant} have left (days, shifts or pieces), and how many do you use per day?`,
    };
  }

  const marginMs = Date.parse(runoutAt) - Date.parse(best.readyAt);
  const stopped = Date.parse(runoutAt) <= nowMs;
  const state: LineStopState = stopped ? 'stopped' : marginMs < 0 ? 'miss' : marginMs < TIGHT_MS ? 'tight' : 'safe';
  const second = options[1];
  const advice: string[] = [];
  if (state === 'stopped') {
    advice.push(`Their line is down now. Fastest recovery: ${best.label.toLowerCase()} in ${formatDuration(Date.parse(best.readyAt) - nowMs)}. Use premium freight and tell ${args.customerName} the recovery time.${crewNote}`);
  } else if (state === 'miss') {
    advice.push(`The earliest good parts (${best.label.toLowerCase()}) arrive ${formatDuration(-marginMs)} after the line runs out. Start it now, add premium freight or a second crew, and warn ${args.customerName} before they find out.${crewNote}`);
  } else if (state === 'tight') {
    advice.push(`${best.label} with only ${formatDuration(marginMs)} to spare. Start it now: a delay of ${formatDuration(marginMs)} stops their line.${crewNote}`);
    if (second) advice.push(`Back-up: ${second.label.toLowerCase()} (${Date.parse(second.readyAt) <= Date.parse(runoutAt) ? 'also in time' : `${formatDuration(Date.parse(second.readyAt) - Date.parse(runoutAt))} too late`}).`);
  } else {
    advice.push(`${best.label} with ${formatDuration(marginMs)} to spare.${crewNote}`);
  }
  if (onTheWay && best.key !== 'clean_shipment' && Date.parse(onTheWay.eta!) > Date.parse(runoutAt)) {
    advice.push(`Do not count on ${onTheWay.asn}: it arrives ${formatDuration(Date.parse(onTheWay.eta!) - Date.parse(runoutAt))} after the line runs out.`);
  }

  const headline = state === 'stopped' ? `${where}'s line has stopped for lack of good parts.`
    : state === 'miss' ? `${where}'s line will stop: good parts arrive ${formatDuration(-marginMs)} too late.`
    : state === 'tight' ? `${where}'s line keeps running only if you act now (${formatDuration(marginMs)} to spare).`
    : `${where}'s line is covered (${formatDuration(marginMs)} to spare).`;
  return { state, plant, runoutAt, basis, usagePerHour: usage, options, best, marginMs, crews, headline, advice };
}
