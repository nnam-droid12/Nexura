/**
 * Forge SQL schema. Instants are ISO strings and civil dates are `YYYY-MM-DD` strings:
 * both sort correctly as text and avoid any server-side timezone conversion.
 * DDL is idempotent; migrations run from a queue consumer on install/upgrade.
 */
import { migrationRunner } from '@forge/sql';

export const MIGRATIONS: [string, string][] = [
  [
    'v003_activity',
    `CREATE TABLE IF NOT EXISTS activity (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      at VARCHAR(32) NOT NULL,
      kind VARCHAR(32) NOT NULL,
      promise_id VARCHAR(40),
      issue_key VARCHAR(40),
      actor VARCHAR(128),
      summary VARCHAR(1024),
      INDEX idx_act_promise (promise_id),
      INDEX idx_act_at (at)
    )`,
  ],
  [
    'v004_quality_register',
    `CREATE TABLE IF NOT EXISTS q_entities (
      kind VARCHAR(16) NOT NULL,
      id VARCHAR(96) NOT NULL,
      ref1 VARCHAR(96),
      ref2 VARCHAR(96),
      at VARCHAR(32),
      body MEDIUMTEXT NOT NULL,
      source VARCHAR(16) NOT NULL DEFAULT 'import',
      updated_at VARCHAR(32) NOT NULL,
      PRIMARY KEY (kind, id),
      INDEX idx_q_ref1 (kind, ref1),
      INDEX idx_q_ref2 (kind, ref2),
      INDEX idx_q_at (kind, at)
    )`,
  ],
  [
    'v005_quality_escapes',
    `CREATE TABLE IF NOT EXISTS q_escapes (
      id VARCHAR(40) PRIMARY KEY,
      issue_key VARCHAR(40) NOT NULL,
      customer_id VARCHAR(64),
      part_no VARCHAR(64),
      defect VARCHAR(24),
      reported_at VARCHAR(32) NOT NULL,
      stage VARCHAR(24) NOT NULL,
      next_due_at VARCHAR(32),
      body MEDIUMTEXT NOT NULL,
      updated_at VARCHAR(32) NOT NULL,
      UNIQUE INDEX idx_qe_issue (issue_key),
      INDEX idx_qe_customer (customer_id),
      INDEX idx_qe_part (part_no),
      INDEX idx_qe_due (stage, next_due_at)
    )`,
  ],
  // The earlier promise-tracking feature was removed: delete everything it stored.
  ['v006_drop_promises', 'DROP TABLE IF EXISTS promises'],
  ['v007_drop_processed_comments', 'DROP TABLE IF EXISTS processed_comments'],
  ['v008_drop_promise_activity', "DELETE FROM activity WHERE kind NOT IN ('escape', 'milestone', 'clock_overdue', 'clock_due_soon', 'containment_ready', '8d')"],
];

export async function runMigrations(): Promise<{ applied: string[] }> {
  for (const [name, ddl] of MIGRATIONS) migrationRunner.enqueue(name, ddl);
  await migrationRunner.run();
  const done = await migrationRunner.list();
  return { applied: done.map((m: { name: string }) => m.name) };
}
