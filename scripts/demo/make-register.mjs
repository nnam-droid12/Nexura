// Writes the example import files (Brightwell Castings, fictional) dated from now:
//   node scripts/demo/make-register.mjs <folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exampleRegisterCsv } from '../../packages/core/dist/index.js';

const dir = process.argv[2];
if (!dir) throw new Error('Give a folder to write the CSV files to.');
mkdirSync(dir, { recursive: true });
for (const f of exampleRegisterCsv()) { writeFileSync(join(dir, f.name), f.text); console.log(join(dir, f.name)); }
