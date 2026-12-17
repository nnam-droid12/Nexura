/**
 * Deploys this same code as the second app registration, the one listed on the Atlassian Marketplace.
 * An app submitted to the Marketplace can no longer be shared by installation link, so the main
 * registration keeps the link and this one carries the listing. Only the app id differs.
 *
 *   node scripts/deploy-marketplace.mjs [development|production] [--approve MAJOR_VERSION_RULE]
 *
 * The id lives in app/marketplace-app-id.txt. The code is built in a copy outside the repository's
 * app folder, so app/manifest.yml is never changed.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'app');
const copy = join(root, '.marketplace-app'); // inside the workspace root, so node_modules still resolves
const [env = 'development', ...rest] = process.argv.slice(2);
if (!['development', 'production'].includes(env)) throw new Error(`Unknown environment: ${env}`);
const idFile = join(app, 'marketplace-app-id.txt');
if (!existsSync(idFile)) throw new Error('app/marketplace-app-id.txt is missing. Register the Marketplace app first.');
const id = readFileSync(idFile, 'utf8').trim();
if (!/^ari:cloud:ecosystem::app\/[0-9a-f-]{36}$/.test(id)) throw new Error(`Not an app id: ${id}`);

const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
// Release checks: a type error or a failed test stops the release; library warnings are shown for review.
run('npm', ['run', 'typecheck', '-w', 'nexura-app'], root);
run('npm', ['run', 'test', '-w', '@nexura/core'], root);
spawnSync('npm', ['audit', '--omit=dev', '--audit-level=high'], { cwd: root, stdio: 'inherit', shell: true });
run('npm', ['run', 'build', '-w', '@nexura/core'], root);
run('npm', ['run', 'build:graph'], app);
rmSync(copy, { recursive: true, force: true });
cpSync(app, copy, { recursive: true, filter: (p) => !p.includes('node_modules') });
for (const f of ['manifest.yml', 'src/twg-queries.json']) {
  const p = join(copy, f);
  const s = readFileSync(p, 'utf8');
  const main = 'ari:cloud:ecosystem::app/ca4be5b9-3225-4f7e-8956-84e364a814dc';
  if (!s.includes(main)) throw new Error(`${f}: main app id not found`);
  writeFileSync(p, s.replaceAll(main, id));
}
run('forge', ['deploy', '-e', env, '--non-interactive', ...rest], copy);
