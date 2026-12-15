import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { BoardsConfig } from '../config/boards.js';
import type { DomoClient } from '../domo/client.js';
import { readCsvFile, toCsv, type Row } from '../lib/csv.js';
import type { Logger } from '../lib/logger.js';
import type { MondayApi } from '../monday/types.js';
import { appendDailySnapshot, columnMapFrom, flattenItem, outputColumns, upsertRows, type ColumnMap } from './flatten.js';

export const DATASETS = {
  ecrRaw: 'ecr_raw',
  tasksRaw: 'tasks_raw',
  snapshot: 'ecr_status_snapshot',
  extractLog: 'extract_log',
} as const;

const SNAPSHOT_COLUMNS = ['snapshot_date', 'item_id', 'status'];
const LOG_COLUMNS = ['run_at', 'board', 'mode', 'rows_extracted', 'rows_total'];

const StateSchema = z.object({ lastRunAt: z.string() });

export interface ExtractOptions {
  api: MondayApi;
  boards: BoardsConfig;
  logger: Logger;
  outDir: string;
  stateDir: string;
  full: boolean;
  now: Date;
  domo?: DomoClient;
}

export interface ExtractResult {
  files: Record<string, string>;
  counts: { board: string; extracted: number; total: number }[];
  mode: 'full' | 'incremental';
}

export async function runExtract(opts: ExtractOptions): Promise<ExtractResult> {
  const { boards, logger, outDir, stateDir, now } = opts;
  mkdirSync(outDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });

  const statePath = join(stateDir, 'last_run.json');
  const lastRunAt = !opts.full && existsSync(statePath) ? StateSchema.parse(JSON.parse(readFileSync(statePath, 'utf8'))).lastRunAt : undefined;
  const mode = lastRunAt ? 'incremental' : 'full';
  // items_page filters by date, so take the whole day of the last run; upserts make the overlap harmless.
  const updatedSince = lastRunAt?.slice(0, 10);
  logger.info({ mode, updatedSince }, 'extract started');

  const file = (name: string) => join(outDir, `${name}.csv`);
  const counts: ExtractResult['counts'] = [];

  const pull = async (boardId: string, boardName: string, columns: ColumnMap, dataset: string): Promise<Row[]> => {
    const fresh: Row[] = [];
    for await (const page of opts.api.itemsPages(boardId, { columnIds: Object.values(columns), updatedSince })) {
      fresh.push(...page.map((item) => flattenItem(item, columns)));
    }
    const rows = mode === 'full' ? upsertRows([], fresh) : upsertRows(readCsvFile(file(dataset)), fresh);
    writeFileSync(file(dataset), toCsv(rows, outputColumns(columns)));
    counts.push({ board: boardName, extracted: fresh.length, total: rows.length });
    logger.info({ board: boardName, extracted: fresh.length, total: rows.length }, 'board extracted');
    return rows;
  };

  const ecrColumns = columnMapFrom(boards.ecr.columns);
  const ecrRows = await pull(boards.ecr.boardId, 'Change Requests', ecrColumns, DATASETS.ecrRaw);
  await pull(boards.tasks.boardId, 'Implementation Tasks', columnMapFrom(boards.tasks.columns), DATASETS.tasksRaw);

  const today = now.toISOString().slice(0, 10);
  const snapshot = appendDailySnapshot(readCsvFile(file(DATASETS.snapshot)), ecrRows, today);
  writeFileSync(file(DATASETS.snapshot), toCsv(snapshot, SNAPSHOT_COLUMNS));

  const log = [
    ...readCsvFile(file(DATASETS.extractLog)),
    ...counts.map((c) => ({ run_at: now.toISOString(), board: c.board, mode, rows_extracted: String(c.extracted), rows_total: String(c.total) })),
  ];
  writeFileSync(file(DATASETS.extractLog), toCsv(log, LOG_COLUMNS));

  const files = Object.fromEntries(Object.values(DATASETS).map((d) => [d, file(d)]));
  if (opts.domo) await publishToDomo(opts.domo, files, logger);

  writeFileSync(statePath, JSON.stringify({ lastRunAt: now.toISOString() }, null, 2) + '\n');
  return { files, counts, mode };
}

/** Publishes each CSV as a full REPLACE: local files hold the complete current state, so loads are idempotent. */
async function publishToDomo(domo: DomoClient, files: Record<string, string>, logger: Logger): Promise<void> {
  for (const [name, path] of Object.entries(files)) {
    const rows = readCsvFile(path);
    const columns = Object.keys(rows[0] ?? {});
    let id = await domo.findDataSet(name);
    if (!id) {
      id = await domo.createDataSet(name, columns, `Monday.com ECR sample (fake data): ${name}`);
      logger.info({ dataset: name, id }, 'domo dataset created');
    }
    await domo.importCsv(id, toCsv(rows, columns, { header: false }), 'REPLACE');
    logger.info({ dataset: name, id, rows: rows.length }, 'domo dataset loaded');
  }
}
