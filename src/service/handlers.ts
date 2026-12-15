import type { BoardsConfig } from '../config/boards.js';
import { addWorkingDays, allTasksDone, APPROVAL_SLA_WORKING_DAYS, routeApproval, TASK_TEMPLATE } from '../domain/ecr.js';
import type { Logger } from '../lib/logger.js';
import type { Item, MondayApi } from '../monday/types.js';
import { columnNumber, columnText, linkedItemIds, value } from '../monday/values.js';
import type { WebhookEvent } from './app.js';

export interface HandlerContext {
  api: MondayApi;
  boards: BoardsConfig;
  logger: Logger;
  approvers: { manager: string; director: string };
  thresholdUsd: number;
  today: () => string;
}

/** A problem the board user can fix; its message is written to the Sync Status column. */
class ActionableError extends Error {}

export function createEventHandler(ctx: HandlerContext): (event: WebhookEvent) => Promise<void> {
  const { ecr, tasks } = ctx.boards;
  return async (event) => {
    if (event.boardId === ecr.boardId && event.columnId === ecr.columns.status) {
      await withSyncStatus(ctx, event.pulseId, () => onEcrStatusChange(ctx, event.pulseId));
    } else if (event.boardId === tasks.boardId && event.columnId === tasks.columns.status) {
      await onTaskStatusChange(ctx, event.pulseId);
    } else {
      ctx.logger.debug({ event }, 'event ignored');
    }
  };
}

async function onEcrStatusChange(ctx: HandlerContext, ecrId: string): Promise<string | undefined> {
  // Always refetch: the payload may be stale if the item changed again before we got here.
  const item = await getItem(ctx, ecrId);
  const status = columnText(item, ctx.boards.ecr.columns.status);
  ctx.logger.info({ ecrId, status }, 'ECR status changed');
  switch (status) {
    case 'Awaiting Approval':
      return routeForApproval(ctx, item);
    case 'Approved':
      return startImplementation(ctx, item);
    case 'Rejected':
      return notifyRejected(ctx, item);
    default:
      return undefined;
  }
}

export async function routeForApproval(ctx: HandlerContext, item: Item): Promise<string> {
  const c = ctx.boards.ecr.columns;
  const cost = columnNumber(item, c.costImpact);
  if (cost === undefined) throw new ActionableError('Cost Impact is empty. Fill it in, then set Awaiting Approval again.');

  const role = routeApproval(cost, ctx.thresholdUsd);
  const due = addWorkingDays(ctx.today(), APPROVAL_SLA_WORKING_DAYS);
  await ctx.api.changeColumnValues(ctx.boards.ecr.boardId, item.id, {
    [c.approver]: value.people(ctx.approvers[role]),
    [c.approvalDue]: value.date(due),
  });
  ctx.logger.info({ ecrId: item.id, cost, role, due }, 'approval routed');
  return `routed to ${role}, due ${due}`;
}

export async function startImplementation(ctx: HandlerContext, item: Item): Promise<string> {
  const { ecr, tasks } = ctx.boards;
  const existing = linkedItemIds(item, ecr.columns.tasks);
  if (existing.length > 0) return `tasks already exist (${existing.length})`;

  const taskIds: string[] = [];
  let start = ctx.today();
  for (const name of TASK_TEMPLATE) {
    const end = addWorkingDays(start, 2);
    const previous = taskIds[taskIds.length - 1];
    const id = await ctx.api.createItem({
      boardId: tasks.boardId,
      name: `${name} (${item.name.slice(0, 8)})`,
      values: {
        [tasks.columns.status]: value.status('Not Started'),
        [tasks.columns.timeline]: value.timeline(start, end),
        [tasks.columns.ecr]: value.links(item.id),
        ...(previous ? { [tasks.columns.dependency]: value.links(previous) } : {}),
      },
    });
    taskIds.push(id);
    start = end;
  }

  await ctx.api.changeColumnValues(ecr.boardId, item.id, {
    [ecr.columns.tasks]: value.links(...taskIds),
    [ecr.columns.approvalDate]: value.date(ctx.today()),
    [ecr.columns.status]: value.status('In Implementation'),
  });
  ctx.logger.info({ ecrId: item.id, taskIds }, 'implementation tasks created');
  return `created ${taskIds.length} tasks`;
}

export async function notifyRejected(ctx: HandlerContext, item: Item): Promise<string> {
  const requester = columnText(item, ctx.boards.ecr.columns.requester) || 'Requester';
  await ctx.api.createUpdate(
    item.id,
    `${requester}: this change request was rejected. Revise it and set Status back to "Submitted" to resubmit.`,
  );
  return 'requester notified of rejection';
}

async function onTaskStatusChange(ctx: HandlerContext, taskId: string): Promise<void> {
  const { tasks } = ctx.boards;
  const task = await getItem(ctx, taskId);
  if (columnText(task, tasks.columns.status) !== 'Done') return;

  const ecrId = linkedItemIds(task, tasks.columns.ecr)[0];
  if (!ecrId) {
    ctx.logger.warn({ taskId }, 'task is not linked to an ECR');
    return;
  }
  await withSyncStatus(ctx, ecrId, () => rollUpTasks(ctx, ecrId));
}

export async function rollUpTasks(ctx: HandlerContext, ecrId: string): Promise<string | undefined> {
  const { ecr, tasks } = ctx.boards;
  const item = await getItem(ctx, ecrId);
  if (columnText(item, ecr.columns.status) !== 'In Implementation') return undefined;

  const linked = await ctx.api.getItems(linkedItemIds(item, ecr.columns.tasks));
  const statuses = linked.map((t) => columnText(t, tasks.columns.status));
  if (!allTasksDone(statuses)) {
    ctx.logger.info({ ecrId, done: statuses.filter((s) => s === 'Done').length, total: statuses.length }, 'tasks still open');
    return undefined;
  }
  await ctx.api.changeColumnValues(ecr.boardId, ecrId, { [ecr.columns.status]: value.status('Verification') });
  ctx.logger.info({ ecrId }, 'all tasks done, ECR moved to Verification');
  return 'all tasks done, moved to Verification';
}

async function getItem(ctx: HandlerContext, id: string): Promise<Item> {
  const [item] = await ctx.api.getItems([id]);
  if (!item) throw new Error(`Item ${id} not found`);
  return item;
}

/** Runs a handler and writes its outcome to the ECR's Sync Status column, so failures show on the board. */
async function withSyncStatus(ctx: HandlerContext, ecrId: string, fn: () => Promise<string | undefined>): Promise<void> {
  const { ecr } = ctx.boards;
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  let message: string | undefined;
  try {
    const result = await fn();
    if (result) message = `ok ${stamp}: ${result}`;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    ctx.logger.error({ ecrId, err }, 'handler failed');
    message = `${err instanceof ActionableError ? 'action needed' : 'error'} ${stamp}: ${reason}`.slice(0, 250);
  }
  if (!message) return;
  try {
    await ctx.api.changeColumnValues(ecr.boardId, ecrId, { [ecr.columns.syncStatus]: value.text(message) });
  } catch (err) {
    ctx.logger.error({ ecrId, err }, 'could not write Sync Status');
  }
}
