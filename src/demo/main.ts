import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { serve, type ServerType } from '@hono/node-server';
import { loadBoardsConfig } from '../config/boards.js';
import { loadEnv } from '../config/env.js';
import { todayIso } from '../domain/ecr.js';
import { DomoClient } from '../domo/client.js';
import { startMockDomo } from '../domo/mock-server.js';
import { runExtract } from '../extract/run.js';
import { toCsv } from '../lib/csv.js';
import { logger } from '../lib/logger.js';
import { approvers, createMockAccount, MOCK_PEOPLE } from '../monday/factory.js';
import type { Item } from '../monday/types.js';
import { columnText, linkedItemIds, value } from '../monday/values.js';
import { buildReport } from '../report/build.js';
import { createApp, type WebhookEvent } from '../service/app.js';
import { createEventHandler } from '../service/handlers.js';
import { Deduper, InMemoryQueue } from '../service/queue.js';

/**
 * Scripted walk-through in mock mode: the in-memory Monday.com account sends real HTTP
 * webhooks to the real service, then the extractor loads a mock Domo API and the report is built.
 */

const env = loadEnv({ ...process.env, MONDAY_MODE: 'mock' });
logger.level = process.env.LOG_LEVEL === 'debug' ? 'debug' : 'warn';
const boards = loadBoardsConfig(env);
const { ecr, tasks } = boards;
const outDir = 'out/demo';

const step = (n: number, text: string) => console.log(`\n\x1b[1m${n}. ${text}\x1b[0m`);
const show = (label: string, v: string) => console.log(`   ${label.padEnd(16)} ${v}`);

const { api, snapshotRows } = await createMockAccount(boards, env);

// --- service, listening on a real port ---
const queue = new InMemoryQueue<WebhookEvent>(
  createEventHandler({ api, boards, logger, approvers: approvers(env), thresholdUsd: env.APPROVAL_THRESHOLD_USD, today: () => todayIso() }),
  logger,
);
const app = createApp({ queue, deduper: new Deduper(), logger });
const server: ServerType = await new Promise((resolve) => {
  const s = serve({ fetch: app.fetch, port: 0 }, () => resolve(s));
});
const address = server.address();
const serviceUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/webhooks/monday`;

// --- the mock account posts webhooks like Monday.com would ---
const inFlight: Promise<unknown>[] = [];
const post = (body: unknown) =>
  fetch(serviceUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
let lastEvent: WebhookEvent | undefined;
api.onColumnChange((event) => {
  lastEvent = { ...event, boardId: String(event.boardId), pulseId: String(event.pulseId) };
  inFlight.push(post({ event }));
});

/** Waits until webhooks, the queue and any follow-up webhooks have all finished. */
async function settle(): Promise<void> {
  while (inFlight.length) {
    await Promise.all(inFlight.splice(0));
    await queue.idle();
  }
}
const get = async (id: string): Promise<Item> => {
  const [item] = await api.getItems([id]);
  if (!item) throw new Error(`missing ${id}`);
  return item;
};
const setStatus = async (boardId: string, id: string, column: string, label: string) => {
  await api.changeColumnValues(boardId, id, { [column]: value.status(label) });
  await settle();
};

console.log('\x1b[1mECR workflow demo (mock mode, fake data)\x1b[0m');
console.log(`   service:         ${serviceUrl}`);

step(1, 'Monday.com verifies the webhook URL (challenge handshake)');
show('response', JSON.stringify(await post({ challenge: 'demo-challenge-token' })));

step(2, 'Requester submits an ECR through the Form view');
const id = await api.createItem({
  boardId: ecr.boardId,
  groupId: ecr.groups.open,
  name: 'ECR-0016 [FAKE] Demo: change bracket to 6061-T6 aluminium',
  values: {
    [ecr.columns.status]: value.status('Submitted'),
    [ecr.columns.requester]: value.people(MOCK_PEOPLE.requester),
    [ecr.columns.priority]: value.status('High'),
    [ecr.columns.submittedDate]: value.date(todayIso()),
  },
});
show('item', `${id}  Status = Submitted`);

step(3, 'Triage and impact review: engineering enters the cost');
await setStatus(ecr.boardId, id, ecr.columns.status, 'Triage');
await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.costImpact]: value.number(12_500) });
await setStatus(ecr.boardId, id, ecr.columns.status, 'In Review');
show('Cost Impact', '$12,500');

step(4, 'Status → Awaiting Approval: the service routes it');
await setStatus(ecr.boardId, id, ecr.columns.status, 'Awaiting Approval');
let item = await get(id);
show('Approver', `${columnText(item, ecr.columns.approver)}  ($12,500 ≥ $${env.APPROVAL_THRESHOLD_USD.toLocaleString()} → director)`);
show('Approval Due', `${columnText(item, ecr.columns.approvalDue)}  (+3 working days)`);
show('Sync Status', columnText(item, ecr.columns.syncStatus));

step(5, 'Monday.com retries the same webhook: deduplicated on triggerUuid');
show('response', JSON.stringify(await post({ event: lastEvent })));

step(6, 'Director approves: tasks are created and linked');
await setStatus(ecr.boardId, id, ecr.columns.status, 'Approved');
item = await get(id);
const taskIds = linkedItemIds(item, ecr.columns.tasks);
for (const t of await api.getItems(taskIds)) {
  const dep = linkedItemIds(t, tasks.columns.dependency)[0];
  show(`task ${t.id}`, `${t.name}  [${columnText(t, tasks.columns.timeline)}]${dep ? `  depends on ${dep}` : ''}`);
}
show('ECR Status', columnText(item, ecr.columns.status));
show('Approval Date', columnText(item, ecr.columns.approvalDate));

step(7, 'Engineers finish the tasks: the service rolls up');
for (const [i, taskId] of taskIds.entries()) {
  await setStatus(tasks.boardId, taskId, tasks.columns.status, 'Done');
  show(`task ${i + 1}/${taskIds.length} Done`, `ECR Status = ${columnText(await get(id), ecr.columns.status)}`);
}

step(8, 'QA signs off: Status → Closed (a built-in automation moves it to the Closed group)');
await setStatus(ecr.boardId, id, ecr.columns.status, 'Closed');
show('ECR Status', columnText(await get(id), ecr.columns.status));

step(9, 'Extract to Domo (mock Domo API: OAuth → create DataSets → import CSV)');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/ecr_status_snapshot.csv`, toCsv(snapshotRows, ['snapshot_date', 'item_id', 'status']));
const domoCreds = { clientId: 'demo-client', clientSecret: 'demo-secret' };
const mockDomo = await startMockDomo(domoCreds);
const domo = new DomoClient({ host: mockDomo.url, ...domoCreds, logger });
const result = await runExtract({ api, boards, logger, outDir, stateDir: `${outDir}/state`, full: true, now: new Date(), domo });
for (const ds of mockDomo.datasets.values()) show(`domo ${ds.name}`, `${ds.rows.length} rows, ${ds.columns.length} columns`);
console.log('   CSV files:');
for (const path of Object.values(result.files)) console.log(`     ${path}`);

step(10, 'Build the reporting preview (the Magic ETL + cards, in DuckDB)');
const report = await buildReport(outDir);
const kpis = report.cards.kpis?.[0] ?? {};
show('cycle time', `${kpis.avg_cycle_days} days avg (Submitted → Approval Date)`);
show('on-time', `${kpis.on_time_pct}% approved within 3 working days`);
show('report', report.path);

mockDomo.close();
server.close();
console.log('\nDone.');
