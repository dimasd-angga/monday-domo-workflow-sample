import type { BoardsConfig } from '../config/boards.js';
import type { Env } from '../config/env.js';
import { todayIso } from '../domain/ecr.js';
import type { Logger } from '../lib/logger.js';
import { populate, type SnapshotRow } from '../setup/populate.js';
import { GraphQLClient } from './graphql.js';
import { LiveMondayApi } from './live.js';
import { MockMondayApi } from './mock.js';
import type { MondayApi } from './types.js';

export const MOCK_PEOPLE = { requester: '1003', manager: '1001', director: '1002' };
const MOCK_USER_NAMES = { '1001': 'Alex Manager (fake)', '1002': 'Dana Director (fake)', '1003': 'Sam Engineer (fake)' };

export function createGraphQLClient(env: Env, logger: Logger): GraphQLClient {
  if (!env.MONDAY_API_TOKEN) throw new Error('MONDAY_API_TOKEN is not set');
  return new GraphQLClient({ token: env.MONDAY_API_TOKEN, apiVersion: env.MONDAY_API_VERSION, logger });
}

export interface MockAccount {
  api: MockMondayApi;
  snapshotRows: SnapshotRow[];
}

export async function createMockAccount(boards: BoardsConfig, env: Env, today = todayIso()): Promise<MockAccount> {
  const api = new MockMondayApi(boards, MOCK_USER_NAMES);
  const { snapshotRows } = await populate(api, boards, MOCK_PEOPLE, env.APPROVAL_THRESHOLD_USD, today);
  return { api, snapshotRows };
}

export async function createMondayApi(env: Env, boards: BoardsConfig, logger: Logger): Promise<MondayApi> {
  if (env.MONDAY_MODE === 'live') return new LiveMondayApi(createGraphQLClient(env, logger), logger);
  return (await createMockAccount(boards, env)).api;
}

/** In mock mode the approvers are the fake users; in live mode they come from env. */
export function approvers(env: Env): { manager: string; director: string } {
  return env.MONDAY_MODE === 'live'
    ? { manager: env.MANAGER_USER_ID, director: env.DIRECTOR_USER_ID }
    : { manager: MOCK_PEOPLE.manager, director: MOCK_PEOPLE.director };
}
