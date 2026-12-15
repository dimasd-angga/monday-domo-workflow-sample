import { serve } from '@hono/node-server';
import { loadBoardsConfig } from '../config/boards.js';
import { loadEnv } from '../config/env.js';
import { todayIso } from '../domain/ecr.js';
import { logger } from '../lib/logger.js';
import { approvers, createMondayApi } from '../monday/factory.js';
import { createApp, type WebhookEvent } from './app.js';
import { createEventHandler } from './handlers.js';
import { Deduper, InMemoryQueue } from './queue.js';

const env = loadEnv();
const boards = loadBoardsConfig(env);
const api = await createMondayApi(env, boards, logger);

const handler = createEventHandler({
  api,
  boards,
  logger,
  approvers: approvers(env),
  thresholdUsd: env.APPROVAL_THRESHOLD_USD,
  today: () => todayIso(),
});

const app = createApp({
  queue: new InMemoryQueue<WebhookEvent>(handler, logger),
  deduper: new Deduper(),
  logger,
  signingSecret: env.MONDAY_SIGNING_SECRET,
});

serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => {
  logger.info({ port, mode: env.MONDAY_MODE, jwt: Boolean(env.MONDAY_SIGNING_SECRET) }, 'webhook service listening');
});
