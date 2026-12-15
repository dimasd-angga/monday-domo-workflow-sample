import { z } from 'zod';
import { loadBoardsConfig } from '../config/boards.js';
import { loadEnv } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { createGraphQLClient } from '../monday/factory.js';

/**
 * Registers change_specific_column_value webhooks on the two status columns.
 * Monday.com sends a challenge to the URL on creation, so the service must be running
 * and reachable at PUBLIC_URL first.
 */

const env = loadEnv();
if (env.MONDAY_MODE !== 'live') throw new Error('setup:webhooks talks to a real account. Set MONDAY_MODE=live.');
if (!env.PUBLIC_URL) throw new Error('PUBLIC_URL is required (e.g. a cloudflared tunnel URL)');

const boards = loadBoardsConfig(env);
const gql = createGraphQLClient(env, logger);
const url = `${env.PUBLIC_URL.replace(/\/$/, '')}/webhooks/monday`;

const targets = [
  { boardId: boards.ecr.boardId, columnId: boards.ecr.columns.status },
  { boardId: boards.tasks.boardId, columnId: boards.tasks.columns.status },
];

for (const t of targets) {
  const existing = await gql.request(
    `query ($b: ID!) { webhooks(board_id: $b) { id event config } }`,
    { b: t.boardId },
    z.object({ webhooks: z.array(z.object({ id: z.string(), event: z.string(), config: z.string().nullable() })) }),
  );
  // The webhooks query doesn't return the URL, and tunnel URLs change between sessions,
  // so replace any webhook for the same event and column instead of guessing whether it's current.
  const stale = existing.webhooks.filter((w) => w.event === 'change_specific_column_value' && w.config?.includes(t.columnId));
  for (const w of stale) {
    await gql.request(`mutation ($id: ID!) { delete_webhook(id: $id) { id } }`, { id: w.id }, z.unknown());
    logger.info({ ...t, webhookId: w.id }, 'previous webhook removed');
  }
  const created = await gql.request(
    `mutation ($b: ID!, $url: String!, $config: JSON) {
      create_webhook(board_id: $b, url: $url, event: change_specific_column_value, config: $config) { id }
    }`,
    { b: t.boardId, url, config: JSON.stringify({ columnId: t.columnId }) },
    z.object({ create_webhook: z.object({ id: z.string() }) }),
  );
  logger.info({ ...t, url, webhookId: created.create_webhook.id }, 'webhook registered');
}
