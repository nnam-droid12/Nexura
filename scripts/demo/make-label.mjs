/**
 * Generates a realistic container label (Global Transport Label / AIAG B-10 style) for the demo:
 * stacked Code 128 barcodes with ANSI MH10.8.2 data identifiers plus a 2D DataMatrix (ISO/IEC 15434).
 * Usage: node scripts/demo/make-label.mjs [lot] [out.png]   (default lot L2611)
 * The customer photographs this label; Nexura decodes it inside Forge.
 */
import bwipjs from 'bwip-js';
import { PNG } from 'pngjs';
import { writeFileSync } from 'node:fs';

const lot = process.argv[2] ?? 'L2611';
const out = process.argv[3] ?? `scripts/demo/label-${lot}.png`;
const GS = '\u001d', RS = '\u001e', EOT = '\u0004';

async function render(opts) {
  const buf = await bwipjs.toBuffer({ scale: 3, includetext: true, textxalign: 'center', textsize: 9, paddingwidth: 10, paddingheight: 6, backgroundcolor: 'FFFFFF', ...opts });
  return PNG.sync.read(buf);
}

const rows = [
  await render({ bcid: 'code128', text: 'PHM-55102-A', alttext: '(P) CUST PART NO  HM-55102-A', height: 12 }),
  await render({ bcid: 'code128', text: 'Q240', alttext: '(Q) QUANTITY  240', height: 12 }),
  await render({ bcid: 'code128', text: `1T${lot}`, alttext: `(1T) LOT / BATCH  ${lot}`, height: 12 }),
  await render({ bcid: 'code128', text: 'V40217', alttext: '(V) SUPPLIER  40217  KELBROOK PRESSINGS LTD', height: 12 }),
];
const dm = await render({ bcid: 'datamatrix', text: `[)>${RS}06${GS}PHM-55102-A${GS}Q240${GS}1T${lot}${GS}V40217${GS}S000771234${RS}${EOT}`, includetext: false, scale: 4 });

const margin = 30;
const width = Math.max(...rows.map((r) => r.width)) + dm.width + margin * 3;
const height = rows.reduce((a, r) => a + r.height + 14, margin * 2);
const label = new PNG({ width, height });
label.data.fill(255);
let y = margin;
for (const r of rows) { PNG.bitblt(r, label, 0, 0, r.width, r.height, margin, y); y += r.height + 14; }
PNG.bitblt(dm, label, 0, 0, dm.width, dm.height, width - dm.width - margin, margin);
// border
for (let x = 0; x < width; x++) for (const yy of [2, 3, height - 3, height - 4]) { const i = (yy * width + x) * 4; label.data[i] = label.data[i + 1] = label.data[i + 2] = 0; }
for (let yy = 0; yy < height; yy++) for (const x of [2, 3, width - 3, width - 4]) { const i = (yy * width + x) * 4; label.data[i] = label.data[i + 1] = label.data[i + 2] = 0; }
writeFileSync(out, PNG.sync.write(label));
console.log(`wrote ${out} (${width}x${height})`);
