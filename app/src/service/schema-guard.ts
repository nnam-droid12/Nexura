/** Make sure the SQL schema exists before any ledger access (install trigger order is not guaranteed). */
import { kvs } from '@forge/kvs';
import { MIGRATIONS, runMigrations } from '../db/schema';

const FLAG = `nexura:schema:${MIGRATIONS.length}`;
let ready = false;

export async function ensureSchema(): Promise<void> {
  if (ready) return;
  if (await kvs.get(FLAG)) { ready = true; return; }
  await runMigrations();
  await kvs.set(FLAG, new Date().toISOString());
  ready = true;
}
