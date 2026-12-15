import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { loadBoardsConfig } from '../config/boards.js';
import { loadEnv } from '../config/env.js';
import { DomoClient } from '../domo/client.js';
import { toCsv } from '../lib/csv.js';
import { logger } from '../lib/logger.js';
import { createMockAccount, createMondayApi } from '../monday/factory.js';
import type { MondayApi } from '../monday/types.js';
import { DATASETS, runExtract } from './run.js';

const env = loadEnv();
const boards = loadBoardsConfig(env);
const full = process.argv.includes('--full');
// Separate folders per mode so mock runs never mix with live incremental state.
const outDir = `out/${env.MONDAY_MODE}`;
const stateDir = `state/${env.MONDAY_MODE}`;

let api: MondayApi;
if (env.MONDAY_MODE === 'mock') {
  const account = await createMockAccount(boards, env);
  api = account.api;
  // A fresh mock account has no history yet; start the snapshot file with the fake backfill.
  const snapshotPath = `${outDir}/${DATASETS.snapshot}.csv`;
  if (!existsSync(snapshotPath)) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(snapshotPath, toCsv(account.snapshotRows, ['snapshot_date', 'item_id', 'status']));
  }
} else {
  api = await createMondayApi(env, boards, logger);
}

const domo =
  env.DOMO_CLIENT_ID && env.DOMO_CLIENT_SECRET
    ? new DomoClient({ host: env.DOMO_API_HOST, clientId: env.DOMO_CLIENT_ID, clientSecret: env.DOMO_CLIENT_SECRET, logger })
    : undefined;
if (!domo) logger.info('DOMO_CLIENT_ID/SECRET not set: writing CSVs only');

const result = await runExtract({ api, boards, logger, outDir, stateDir, full, now: new Date(), domo });
for (const path of Object.values(result.files)) console.log(path);
