import { readFileSync } from 'node:fs';
import { pino } from 'pino';
import { loadBoardsConfig } from '../src/config/boards.js';
import { loadEnv } from '../src/config/env.js';
import { createMockAccount } from '../src/monday/factory.js';
import type { HandlerContext } from '../src/service/handlers.js';

export const silentLogger = pino({ level: 'silent' });
export const env = loadEnv({ MONDAY_MODE: 'mock' });
export const boards = loadBoardsConfig(env);

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(`fixtures/graphql/${name}.json`, 'utf8'));
}

export async function mockContext(today = '2026-12-15') {
  const { api } = await createMockAccount(boards, env, today);
  const ctx: HandlerContext = {
    api,
    boards,
    logger: silentLogger,
    approvers: { manager: '1001', director: '1002' },
    thresholdUsd: 10_000,
    today: () => today,
  };
  return { api, ctx };
}
