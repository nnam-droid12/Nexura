/**
 * Forge SQL schema. Instants are ISO strings and civil dates are `YYYY-MM-DD` strings:
 * both sort correctly as text and avoid any server-side timezone conversion.
 * DDL is idempotent; migrations run from a queue consumer on install/upgrade.
 */
import { migrationRunner } from '@forge/sql';

export const MIGRATIONS: [string, string][] = [
  [
    'v001_promises',
    `CREATE TABLE IF NOT EXISTS promises (
      id VARCHAR(40) PRIMARY KEY,
      source_type VARCHAR(20) NOT NULL,
      source_issue_key VARCHAR(40) NOT NULL,
      source_project_key VARCHAR(20),
      source_comment_id VARCHAR(40) NOT NULL,
      source_url VARCHAR(512),
      quote TEXT NOT NULL,
      quote_start INT,
      quote_end INT,
      made_by VARCHAR(128),
      made_at VARCHAR(32),
      customer_org_id VARCHAR(64),
      customer_org_name VARCHAR(255),
      reporter_account_id VARCHAR(128),
      promise_kind VARCHAR(16),
      promised_date VARCHAR(10),
      promised_version_id VARCHAR(32),
      promised_version_name VARCHAR(255),
      promised_quarter VARCHAR(8),
      promised_raw VARCHAR(255),
      promised_precision VARCHAR(16),
      promised_derivation VARCHAR(255),
      target_work_item VARCHAR(40),
      target_epic VARCHAR(40),
      target_version VARCHAR(32),
      target_goal VARCHAR(128),
      target_resolution VARCHAR(16),
      state VARCHAR(24) NOT NULL,
      state_code VARCHAR(48),
      state_text VARCHAR(512),
      owner_account_id VARCHAR(128),
      extractor_model VARCHAR(64),
      prompt_version VARCHAR(32),
      confidence DOUBLE,
      reasons_json TEXT,
      evidence_json MEDIUMTEXT,
      history_json MEDIUMTEXT,
      created_at VARCHAR(32),
      updated_at VARCHAR(32),
      INDEX idx_state (state),
      INDEX idx_customer (customer_org_name, state),
      INDEX idx_owner (owner_account_id, state),
      INDEX idx_source_issue (source_issue_key),
      INDEX idx_comment (source_comment_id),
      INDEX idx_target_item (target_work_item),
      INDEX idx_target_epic (target_epic),
      INDEX idx_target_version (target_version),
      INDEX idx_promised_date (promised_date)
    )`,
  ],
  [
    'v002_processed_comments',
    `CREATE TABLE IF NOT EXISTS processed_comments (
      comment_id VARCHAR(40) PRIMARY KEY,
      issue_key VARCHAR(40) NOT NULL,
      text_hash VARCHAR(16) NOT NULL,
      prefilter_reason VARCHAR(40) NOT NULL,
      extractor_mode VARCHAR(16),
      extractor_model VARCHAR(64),
      candidates INT NOT NULL DEFAULT 0,
      promises INT NOT NULL DEFAULT 0,
      rejected INT NOT NULL DEFAULT 0,
      input_tokens INT NOT NULL DEFAULT 0,
      output_tokens INT NOT NULL DEFAULT 0,
      processed_at VARCHAR(32) NOT NULL,
      INDEX idx_pc_issue (issue_key)
    )`,
  ],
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
];

export async function runMigrations(): Promise<{ applied: string[] }> {
  for (const [name, ddl] of MIGRATIONS) migrationRunner.enqueue(name, ddl);
  await migrationRunner.run();
  const done = await migrationRunner.list();
  return { applied: done.map((m: { name: string }) => m.name) };
}
