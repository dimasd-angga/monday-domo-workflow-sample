import { mkdirSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { BoardsConfigSchema, LIVE_CONFIG_PATH, writeBoardsConfig, type BoardsConfig } from '../config/boards.js';
import { loadEnv } from '../config/env.js';
import { todayIso } from '../domain/ecr.js';
import { toCsv } from '../lib/csv.js';
import { logger } from '../lib/logger.js';
import { createGraphQLClient } from '../monday/factory.js';
import type { GraphQLClient } from '../monday/graphql.js';
import { LiveMondayApi } from '../monday/live.js';
import {
  BOARD_NAMES,
  columnIds,
  ECR_COLUMNS,
  ECR_GROUPS,
  PART_COLUMNS,
  PART_MIRROR,
  TASK_COLUMNS,
  type ColumnSpec,
} from './board-spec.js';
import { populate } from './populate.js';

/**
 * Creates the three boards, their columns and groups, seeds fake data and writes
 * config/boards.json. Idempotent: boards are found by name and columns by their fixed IDs.
 */

const env = loadEnv();
if (env.MONDAY_MODE !== 'live') throw new Error('setup:boards talks to a real account. Set MONDAY_MODE=live.');
if (!env.MONDAY_WORKSPACE_ID) throw new Error('MONDAY_WORKSPACE_ID is required');
const workspaceId = env.MONDAY_WORKSPACE_ID;
const gql = createGraphQLClient(env, logger);

const BoardSchema = z.object({
  id: z.string(),
  name: z.string(),
  items_count: z.number().nullable(),
  columns: z.array(z.object({ id: z.string(), type: z.string(), title: z.string(), settings_str: z.string().optional() })),
  groups: z.array(z.object({ id: z.string(), title: z.string() })),
});
type Board = z.infer<typeof BoardSchema>;

async function findBoard(name: string): Promise<Board | undefined> {
  const data = await gql.request(
    `query ($ws: [ID]) { boards(workspace_ids: $ws, limit: 200) { id name items_count columns { id type title } groups { id title } } }`,
    { ws: [workspaceId] },
    z.object({ boards: z.array(BoardSchema) }),
  );
  return data.boards.find((b) => b.name === name);
}

async function getBoard(id: string): Promise<Board> {
  const data = await gql.request(
    `query ($ids: [ID!]) { boards(ids: $ids) { id name items_count columns { id type title } groups { id title } } }`,
    { ids: [id] },
    z.object({ boards: z.array(BoardSchema) }),
  );
  const board = data.boards[0];
  if (!board) throw new Error(`Board ${id} not found`);
  return board;
}

async function ensureBoard(name: string): Promise<{ board: Board; created: boolean }> {
  const existing = await findBoard(name);
  if (existing) {
    logger.info({ name, id: existing.id }, 'board exists');
    return { board: existing, created: false };
  }
  const data = await gql.request(
    `mutation ($name: String!, $ws: ID) { create_board(board_name: $name, board_kind: public, workspace_id: $ws, empty: true) { id } }`,
    { name, ws: workspaceId },
    z.object({ create_board: z.object({ id: z.string() }) }),
  );
  logger.info({ name, id: data.create_board.id }, 'board created');
  return { board: await getBoard(data.create_board.id), created: true };
}

async function ensureColumns(board: Board, specs: ColumnSpec[], ids: { ecr: string; tasks: string; parts: string }) {
  for (const spec of specs) {
    if (board.columns.some((c) => c.id === spec.id)) continue;
    await gql.request(
      `mutation ($board: ID!, $id: String, $title: String!, $type: ColumnType!, $defaults: JSON) {
        create_column(board_id: $board, id: $id, title: $title, column_type: $type, defaults: $defaults) { id }
      }`,
      { board: board.id, id: spec.id, title: spec.title, type: spec.type, defaults: spec.defaults ? spec.defaults(ids) : null },
      z.unknown(),
    );
    logger.info({ board: board.name, column: spec.id }, 'column created');
  }
}

/** New boards come with sample columns; remove them so only the documented columns remain. */
async function removeDefaultColumns(boardId: string, keep: string[]) {
  const board = await getBoard(boardId);
  for (const col of board.columns) {
    if (col.id === 'name' || keep.includes(col.id)) continue;
    await gql.request(`mutation ($b: ID!, $c: String!) { delete_column(board_id: $b, column_id: $c) { id } }`, { b: boardId, c: col.id }, z.unknown());
    logger.info({ board: board.name, column: col.id }, 'default column removed');
  }
}

async function ensureGroups(board: Board, titles: string[], removeOthers: boolean): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  // create_group inserts at the top, so create in reverse to end up in `titles` order.
  for (const title of [...titles].reverse()) {
    const found = board.groups.find((g) => g.title === title);
    if (found) {
      result[title] = found.id;
      continue;
    }
    const data = await gql.request(
      `mutation ($b: ID!, $t: String!) { create_group(board_id: $b, group_name: $t) { id } }`,
      { b: board.id, t: title },
      z.object({ create_group: z.object({ id: z.string() }) }),
    );
    result[title] = data.create_group.id;
  }
  if (removeOthers) {
    for (const g of board.groups.filter((g) => !titles.includes(g.title))) {
      await gql.request(`mutation ($b: ID!, $g: String!) { delete_group(board_id: $b, group_id: $g) { id } }`, { b: board.id, g: g.id }, z.unknown());
    }
  }
  return result;
}

async function ensurePartsMirror(partsBoardId: string, ecrBoardId: string, ecrStatusColumn: string): Promise<void> {
  const parts = await getBoard(partsBoardId);
  if (parts.columns.some((c) => c.id === PART_MIRROR.id)) return;
  const reflection = parts.columns.find((c) => c.type === 'board_relation');
  if (!reflection) {
    logger.warn('No reflection column on Parts for ecr_part; add the "Open ECRs" mirror by hand (see docs/monday-ui.md)');
    return;
  }
  await gql.request(
    `mutation ($b: ID!, $id: String, $t: String!, $d: JSON) { create_column(board_id: $b, id: $id, title: $t, column_type: mirror, defaults: $d) { id } }`,
    {
      b: partsBoardId,
      id: PART_MIRROR.id,
      t: PART_MIRROR.title,
      d: {
        settings: {
          relation_column: { [reflection.id]: true },
          displayed_linked_columns: [{ board_id: ecrBoardId, column_ids: [ecrStatusColumn] }],
        },
      },
    },
    z.unknown(),
  );
  logger.info({ column: PART_MIRROR.id }, 'mirror column created');
}

async function main(gqlClient: GraphQLClient) {
  const ecr = await ensureBoard(BOARD_NAMES.ecr);
  const tasks = await ensureBoard(BOARD_NAMES.tasks);
  const parts = await ensureBoard(BOARD_NAMES.parts);
  const ids = { ecr: ecr.board.id, tasks: tasks.board.id, parts: parts.board.id };

  await ensureColumns(parts.board, PART_COLUMNS, ids);
  await ensureColumns(tasks.board, TASK_COLUMNS, ids);
  await ensureColumns(ecr.board, ECR_COLUMNS, ids);
  await ensurePartsMirror(ids.parts, ids.ecr, 'ecr_status');

  if (ecr.created) await removeDefaultColumns(ids.ecr, ECR_COLUMNS.map((c) => c.id));
  if (tasks.created) await removeDefaultColumns(ids.tasks, TASK_COLUMNS.map((c) => c.id));
  if (parts.created) {
    const keep = (await getBoard(ids.parts)).columns.filter((c) => c.type === 'board_relation' || c.type === 'mirror').map((c) => c.id);
    await removeDefaultColumns(ids.parts, [...PART_COLUMNS.map((c) => c.id), ...keep]);
  }
  const groups = await ensureGroups(await getBoard(ids.ecr), [ECR_GROUPS.open, ECR_GROUPS.closed], ecr.created);
  if (tasks.created) await ensureGroups(await getBoard(ids.tasks), ['Tasks'], true);
  if (parts.created) await ensureGroups(await getBoard(ids.parts), ['Parts'], true);

  const config: BoardsConfig = BoardsConfigSchema.parse({
    ecr: { boardId: ids.ecr, groups: { open: groups[ECR_GROUPS.open], closed: groups[ECR_GROUPS.closed] }, columns: columnIds(ECR_COLUMNS) },
    tasks: { boardId: ids.tasks, columns: columnIds(TASK_COLUMNS) },
    parts: { boardId: ids.parts, columns: { ...columnIds(PART_COLUMNS), openEcrs: PART_MIRROR.id } },
  });
  writeBoardsConfig(LIVE_CONFIG_PATH, config);
  logger.info({ path: LIVE_CONFIG_PATH }, 'board config written');

  const ecrBoard = await getBoard(ids.ecr);
  if ((ecrBoard.items_count ?? 0) > 0) {
    logger.info('Change Requests already has items; skipping seed');
    return;
  }
  const api = new LiveMondayApi(gqlClient, logger);
  const people = { requester: env.MANAGER_USER_ID, manager: env.MANAGER_USER_ID, director: env.DIRECTOR_USER_ID };
  const seeded = await populate(api, config, people, env.APPROVAL_THRESHOLD_USD, todayIso());
  mkdirSync('out/live', { recursive: true });
  writeFileSync('out/live/ecr_status_snapshot.csv', toCsv(seeded.snapshotRows, ['snapshot_date', 'item_id', 'status']));
  logger.info({ ecrs: seeded.ecrCount, tasks: seeded.taskCount }, 'fake sample data seeded (history backfilled to out/live)');
}

await main(gql);
