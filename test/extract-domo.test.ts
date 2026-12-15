import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomoClient } from '../src/domo/client.js';
import { startMockDomo } from '../src/domo/mock-server.js';
import { runExtract } from '../src/extract/run.js';
import { parseCsv } from '../src/lib/csv.js';
import { createMockAccount } from '../src/monday/factory.js';
import { buildReport } from '../src/report/build.js';
import { boards, env, silentLogger } from './helpers.js';

const creds = { clientId: 'cid', clientSecret: 'secret' };
let domoServer: Awaited<ReturnType<typeof startMockDomo>>;
beforeAll(async () => {
  domoServer = await startMockDomo(creds);
});
afterAll(() => domoServer.close());

describe('DomoClient', () => {
  it('creates a DataSet once, then finds and reuses it', async () => {
    const domo = new DomoClient({ host: domoServer.url, ...creds, logger: silentLogger });
    expect(await domo.findDataSet('unit_test_ds')).toBeUndefined();
    const id = await domo.createDataSet('unit_test_ds', ['a', 'b'], 'test');
    expect(await domo.findDataSet('unit_test_ds')).toBe(id);

    await domo.importCsv(id, '1,x\n2,"y, z"\n');
    await domo.importCsv(id, '3,w\n', 'APPEND');
    expect(domoServer.datasets.get(id)?.rows).toEqual([['1', 'x'], ['2', 'y, z'], ['3', 'w']]);
  });

  it('fails clearly with wrong credentials', async () => {
    const domo = new DomoClient({ host: domoServer.url, clientId: 'cid', clientSecret: 'wrong', logger: silentLogger });
    await expect(domo.findDataSet('x')).rejects.toThrow(/token request failed: HTTP 401/);
  });
});

describe('extract → Domo → report', () => {
  it('writes CSVs, loads them to Domo, and the report reconciles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecr-'));
    const { api } = await createMockAccount(boards, env, '2026-12-15');
    const domo = new DomoClient({ host: domoServer.url, ...creds, logger: silentLogger });

    const first = await runExtract({ api, boards, logger: silentLogger, outDir: dir, stateDir: dir, full: false, now: new Date('2026-12-15T10:00:00Z'), domo });
    expect(first.mode).toBe('full');
    expect(first.counts).toEqual([
      { board: 'Change Requests', extracted: 15, total: 15 },
      { board: 'Implementation Tasks', extracted: 18, total: 18 },
    ]);
    const loaded = [...domoServer.datasets.values()].find((d) => d.name === 'ecr_raw');
    expect(loaded?.rows).toHaveLength(15);

    const second = await runExtract({ api, boards, logger: silentLogger, outDir: dir, stateDir: dir, full: false, now: new Date('2026-12-15T11:00:00Z'), domo });
    expect(second.mode).toBe('incremental');
    expect(parseCsv(readFileSync(join(dir, 'ecr_raw.csv'), 'utf8'))).toHaveLength(15);
    expect(parseCsv(readFileSync(join(dir, 'ecr_status_snapshot.csv'), 'utf8'))).toHaveLength(15); // one row per ECR per day

    const { cards } = await buildReport(dir);
    expect(cards.reconciliation).toEqual([
      { board: 'Change Requests', rows_in_mart: 15, rows_logged: 15 },
      { board: 'Implementation Tasks', rows_in_mart: 18, rows_logged: 18 },
    ]);
    expect(cards.ecrs_by_status?.map((r) => r.label)).toContain('Awaiting Approval');
  });
});
