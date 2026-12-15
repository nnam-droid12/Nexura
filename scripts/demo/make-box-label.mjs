/**
 * The customer's "photo of the box": an automotive container label (AIAG B-10 / Global Transport
 * Label style fields) on a cardboard box, as HTML to be rendered by a headless browser.
 * Usage: node scripts/demo/make-box-label.mjs <out.html> [lot]
 * Data identifiers follow ANSI MH10.8.2 (P, Q, 1T, V, S); the 2D code is ISO/IEC 15434.
 */
import bwipjs from 'bwip-js';
import { writeFileSync } from 'node:fs';

const out = process.argv[2];
const lot = process.argv[3] ?? 'L2611';
const GS = '\u001d', RS = '\u001e', EOT = '\u0004';
const img = async (o) => `data:image/png;base64,${(await bwipjs.toBuffer({ scale: 4, backgroundcolor: 'FFFFFF', paddingwidth: 8, ...o })).toString('base64')}`;
const bar = (text) => img({ bcid: 'code128', text, height: 13 });
const [part, qty, lotBar, supplier, serial] = await Promise.all([bar('PHM-55102-A'), bar('Q240'), bar(`1T${lot}`), bar('V40217'), bar('S000771234')]);
const dm = await img({ bcid: 'datamatrix', text: `[)>${RS}06${GS}PHM-55102-A${GS}Q240${GS}1T${lot}${GS}V40217${GS}S000771234${RS}${EOT}`, scale: 8 });

writeFileSync(out, `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}body{width:1600px;height:1200px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#111;
background:repeating-linear-gradient(90deg,rgba(90,58,24,.05) 0 3px,rgba(255,230,190,.05) 3px 9px),linear-gradient(115deg,#cfa671,#bd9059 55%,#a87c48)}
.tape{position:absolute;left:0;right:0;top:34px;height:92px;background:rgba(226,200,150,.5);border-block:1px solid rgba(120,85,40,.25)}
.l{position:absolute;left:150px;top:165px;width:1300px;height:900px;background:#fdfdfb;border:4px solid #111;box-shadow:0 3px 14px rgba(50,28,5,.45);transform:rotate(-1.1deg);display:grid;grid-template-columns:repeat(12,1fr);grid-template-rows:150px 235px 235px 1fr}
.l>div{border:2px solid #111;padding:10px 16px;overflow:hidden;position:relative}.k{font-size:17px;letter-spacing:.3px}.b{font-weight:700;font-size:25px;line-height:1.25;margin-top:5px}
.v{font-weight:700;line-height:1;margin:6px 0 8px}img.c{display:block;height:92px}</style>
<div class="tape"></div><div class="l">
<div style="grid-column:span 5"><div class="k">SHIP FROM</div><div class="b">KELBROOK PRESSINGS LTD<br>Kelbrook, United Kingdom</div></div>
<div style="grid-column:span 5"><div class="k">SHIP TO</div><div class="b">HALDEN MOTOR WORKS<br>Sunderland Assembly, Dock 7</div></div>
<div style="grid-column:span 2"><div class="k">CONTAINER</div><div class="v" style="font-size:44px;margin-top:20px">18 / 30</div></div>
<div style="grid-column:span 9"><div class="k">PART NO. CUSTOMER (P)</div><div class="v" style="font-size:72px">HM-55102-A</div><img class="c" src="${part}"></div>
<div style="grid-column:span 3;display:flex;align-items:center;justify-content:center"><img src="${dm}" style="width:200px"></div>
<div style="grid-column:span 5"><div class="k">QUANTITY (Q)</div><div class="v" style="font-size:68px">240 <span style="font-size:30px">PCS</span></div><img class="c" src="${qty}"></div>
<div style="grid-column:span 7"><div class="k">LOT / BATCH NO. (1T)</div><div class="v" style="font-size:68px">${lot}</div><img class="c" src="${lotBar}"></div>
<div style="grid-column:span 4"><div class="k">SUPPLIER ID (V)</div><div class="v" style="font-size:42px">40217</div><img class="c" src="${supplier}"></div>
<div style="grid-column:span 5"><div class="k">SERIAL NO. (S)</div><div class="v" style="font-size:42px">000771234</div><img class="c" src="${serial}"></div>
<div style="grid-column:span 3"><div class="k">DESCRIPTION</div><div class="b" style="font-size:27px">BRACKET<br>REAR SEAT RH</div><div style="margin-top:18px;font-weight:700;border:3px solid #111;display:inline-block;padding:5px 10px;font-size:23px">SAFETY PART</div></div>
</div>`);
