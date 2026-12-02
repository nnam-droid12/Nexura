/**
 * Label photos on a complaint: download image attachments and decode their barcodes inside
 * the Forge function (pure JavaScript, no external service, no AI, no cost).
 * A label usually stacks several linear barcodes, so the image is also scanned in horizontal
 * bands; every distinct decoded value is kept.
 */
import api, { route } from '@forge/api';
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { parseLabel, type LabelFacts } from '@nexura/core';

interface Attachment { id: string; filename: string; mimeType: string; size: number }

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 4;

export async function imageAttachments(issueKey: string): Promise<Attachment[]> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=attachment`, { headers: { Accept: 'application/json' } });
  if (res.status !== 200) return [];
  const j = (await res.json()) as { fields?: { attachment?: Attachment[] } };
  return (j.fields?.attachment ?? []).filter((a) => /^image\/(jpe?g|png)$/i.test(a.mimeType) && a.size <= MAX_BYTES).slice(0, MAX_IMAGES);
}

async function download(id: string): Promise<Uint8Array | null> {
  const res = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${id}`, { headers: { Accept: '*/*' } });
  if (res.status !== 200) return null;
  return new Uint8Array(await res.arrayBuffer());
}

interface Rgba { width: number; height: number; data: Uint8Array }

function decodeImage(bytes: Uint8Array, mime: string): Rgba | null {
  try {
    if (/png/i.test(mime)) {
      const B = (globalThis as unknown as { Buffer: { from(b: Uint8Array): Parameters<typeof PNG.sync.read>[0] } }).Buffer;
      const png = PNG.sync.read(B.from(bytes));
      return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
    }
    const img = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 512 });
    return { width: img.width, height: img.height, data: img.data };
  } catch {
    return null;
  }
}

/** Luminance of a region, optionally downscaled so phone photos stay fast. */
function luminance(img: Rgba, y0: number, y1: number, scale: number): { lum: Uint8ClampedArray; w: number; h: number } {
  const w = Math.max(1, Math.floor(img.width / scale));
  const h = Math.max(1, Math.floor((y1 - y0) / scale));
  const lum = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const sy = y0 + y * scale;
    for (let x = 0; x < w; x++) {
      const i = (sy * img.width + x * scale) * 4;
      lum[y * w + x] = (img.data[i]! * 299 + img.data[i + 1]! * 587 + img.data[i + 2]! * 114) / 1000;
    }
  }
  return { lum, w, h };
}

function reader(): MultiFormatReader {
  const r = new MultiFormatReader();
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX, BarcodeFormat.PDF_417]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  r.setHints(hints);
  return r;
}

function tryDecode(r: MultiFormatReader, lum: Uint8ClampedArray, w: number, h: number): string | null {
  // zxing logs every unsuccessful detector attempt; keep the Forge logs readable.
  const saved = { warn: console.warn, log: console.log, error: console.error };
  console.warn = console.log = console.error = () => undefined;
  try {
    const src = new RGBLuminanceSource(lum, w, h);
    return r.decodeWithState(new BinaryBitmap(new HybridBinarizer(src))).getText();
  } catch {
    return null;
  } finally {
    console.warn = saved.warn; console.log = saved.log; console.error = saved.error;
  }
}

/** Every distinct barcode value found in the image. */
export function decodeBarcodes(img: Rgba): string[] {
  const r = reader();
  const found = new Set<string>();
  const scale = Math.max(1, Math.ceil(Math.max(img.width, img.height) / 1600));
  const whole = luminance(img, 0, img.height, scale);
  const all = tryDecode(r, whole.lum, whole.w, whole.h);
  if (all) found.add(all);
  // Stacked linear barcodes: scan overlapping horizontal bands.
  for (const bands of [4, 6, 8]) {
    const step = Math.floor(img.height / bands);
    for (let b = 0; b < bands; b++) {
      const y0 = Math.max(0, b * step - Math.floor(step / 3));
      const y1 = Math.min(img.height, (b + 1) * step + Math.floor(step / 3));
      const band = luminance(img, y0, y1, scale);
      const v = tryDecode(r, band.lum, band.w, band.h);
      if (v) found.add(v);
    }
  }
  return [...found];
}

/** Decode label facts from every image attached to the complaint. */
export async function labelFactsFor(issueKey: string, known: { lots: string[]; parts: string[] }): Promise<{ file: string; facts: LabelFacts }[]> {
  const out: { file: string; facts: LabelFacts }[] = [];
  for (const a of await imageAttachments(issueKey)) {
    const bytes = await download(a.id);
    if (!bytes) continue;
    const img = decodeImage(bytes, a.mimeType);
    if (!img) continue;
    const codes = decodeBarcodes(img);
    console.log(`[nexura] ${issueKey} ${a.filename}: ${codes.length} barcode(s) ${JSON.stringify(codes).slice(0, 300)}`);
    if (codes.length) out.push({ file: a.filename, facts: parseLabel(codes, known) });
  }
  return out;
}
