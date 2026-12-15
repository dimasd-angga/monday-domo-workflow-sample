import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import type { Env } from './env.js';

/**
 * Column IDs are chosen by us (create_column accepts an `id`), so they are stable
 * across accounts. Only board IDs differ per account. All code reads columns from
 * here and never matches on column titles.
 */
export const BoardsConfigSchema = z.object({
  ecr: z.object({
    boardId: z.string(),
    groups: z.object({ open: z.string(), closed: z.string() }),
    columns: z.object({
      status: z.string(),
      requester: z.string(),
      priority: z.string(),
      costImpact: z.string(),
      approver: z.string(),
      approvalDue: z.string(),
      submittedDate: z.string(),
      approvalDate: z.string(),
      part: z.string(),
      tasks: z.string(),
      syncStatus: z.string(),
    }),
  }),
  tasks: z.object({
    boardId: z.string(),
    columns: z.object({
      status: z.string(),
      owner: z.string(),
      timeline: z.string(),
      dependency: z.string(),
      ecr: z.string(),
    }),
  }),
  parts: z.object({
    boardId: z.string(),
    columns: z.object({ partNo: z.string(), revision: z.string(), openEcrs: z.string() }),
  }),
});

export type BoardsConfig = z.infer<typeof BoardsConfigSchema>;

export const LIVE_CONFIG_PATH = 'config/boards.json';
export const MOCK_CONFIG_PATH = 'config/boards.mock.json';

export function boardsConfigPath(env: Pick<Env, 'MONDAY_MODE'>): string {
  return env.MONDAY_MODE === 'live' ? LIVE_CONFIG_PATH : MOCK_CONFIG_PATH;
}

export function loadBoardsConfig(env: Pick<Env, 'MONDAY_MODE'>): BoardsConfig {
  const path = boardsConfigPath(env);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`${path} not found. Run \`pnpm setup:boards\` first (live mode).`);
  }
  return BoardsConfigSchema.parse(JSON.parse(raw));
}

export function writeBoardsConfig(path: string, config: BoardsConfig): void {
  writeFileSync(path, JSON.stringify(BoardsConfigSchema.parse(config), null, 2) + '\n');
}
