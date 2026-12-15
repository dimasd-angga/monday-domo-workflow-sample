import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';
import { renderReport, type CardResults } from './html.js';

export type JsonRow = Record<string, unknown>;

const RAW_TABLES = ['ecr_raw', 'tasks_raw', 'ecr_status_snapshot', 'extract_log'];

/** Splits sql/03_cards.sql into named queries on "-- name: <card>" markers. */
export function parseNamedQueries(sql: string): Record<string, string> {
  const queries: Record<string, string> = {};
  for (const block of sql.split(/^-- name: /m).slice(1)) {
    const [name = '', ...body] = block.split('\n');
    queries[name.trim()] = body.join('\n').trim().replace(/;\s*$/, '');
  }
  return queries;
}

/**
 * Loads the extractor's CSVs into DuckDB as all-STRING tables (like Domo raw DataSets),
 * runs the SQL that mirrors the Magic ETL DataFlow, then each card query.
 */
export async function buildReport(outDir: string, sqlDir = 'sql'): Promise<{ path: string; cards: CardResults }> {
  const db = await DuckDBInstance.create(':memory:');
  const conn = await db.connect();
  for (const table of RAW_TABLES) {
    const file = join(outDir, `${table}.csv`).replace(/'/g, "''");
    await conn.run(`CREATE TABLE ${table} AS SELECT * FROM read_csv('${file}', header = true, all_varchar = true)`);
  }
  for (const step of ['01_ecr_mart.sql', '02_ecr_stage_durations.sql']) {
    await conn.run(readFileSync(join(sqlDir, step), 'utf8'));
  }

  const cards: CardResults = {};
  for (const [name, query] of Object.entries(parseNamedQueries(readFileSync(join(sqlDir, '03_cards.sql'), 'utf8')))) {
    const reader = await conn.runAndReadAll(query);
    cards[name] = reader.getRowObjectsJson() as JsonRow[];
  }
  conn.closeSync();

  const path = join(outDir, 'report.html');
  writeFileSync(path, renderReport(cards, new Date()));
  return { path, cards };
}
