import type { BoardsConfig } from '../config/boards.js';
import type { MondayApi } from '../monday/types.js';
import { value } from '../monday/values.js';
import { addWorkingDays, routeApproval } from '../domain/ecr.js';
import { currentStatus, ecrName, SEED_ECRS, SEED_PARTS, seedDates, seedSnapshotRows, seedTasks } from './seed.js';

export interface People {
  requester: string;
  manager: string;
  director: string;
}

export type SnapshotRow = {
  snapshot_date: string;
  item_id: string;
  status: string;
};

/**
 * Creates the fake parts, ECRs and tasks through the MondayApi interface, so the same code
 * seeds the live account and the in-memory mock. Returns backfilled status history.
 */
export async function populate(
  api: MondayApi,
  boards: BoardsConfig,
  people: People,
  thresholdUsd: number,
  today: string,
): Promise<{ ecrCount: number; taskCount: number; snapshotRows: SnapshotRow[] }> {
  const { ecr, tasks, parts } = boards;
  const partIds = new Map<string, string>();
  for (const p of SEED_PARTS) {
    const id = await api.createItem({
      boardId: parts.boardId,
      name: p.name,
      values: { [parts.columns.partNo]: value.text(p.partNo), [parts.columns.revision]: value.text(p.revision) },
    });
    partIds.set(p.key, id);
  }

  const snapshotRows: SnapshotRow[] = [];
  let taskCount = 0;
  for (const seed of SEED_ECRS) {
    const status = currentStatus(seed);
    const dates = seedDates(seed, today);
    const c = ecr.columns;
    const values: Parameters<MondayApi['createItem']>[0]['values'] = {
      [c.status]: value.status(status),
      [c.priority]: value.status(seed.priority),
      [c.requester]: value.people(people.requester),
      [c.part]: value.links(partIds.get(seed.partKey) ?? ''),
    };
    if (seed.costImpactUsd !== undefined) values[c.costImpact] = value.number(seed.costImpactUsd);
    if (dates.submitted) values[c.submittedDate] = value.date(dates.submitted);
    if (dates.approval) values[c.approvalDate] = value.date(dates.approval);
    if (dates.approvalDue && seed.costImpactUsd !== undefined) {
      const role = routeApproval(seed.costImpactUsd, thresholdUsd);
      values[c.approver] = value.people(people[role]);
      values[c.approvalDue] = value.date(dates.approvalDue);
    }

    const ecrId = await api.createItem({
      boardId: ecr.boardId,
      groupId: status === 'Closed' ? ecr.groups.closed : ecr.groups.open,
      name: ecrName(seed),
      values,
    });
    snapshotRows.push(...seedSnapshotRows(seed, today).map((r) => ({ ...r, item_id: ecrId })));

    const taskIds: string[] = [];
    let start = dates.approval ?? today;
    for (const t of seedTasks(seed)) {
      const end = addWorkingDays(start, 2);
      const previous = taskIds[t.index - 1];
      const taskId = await api.createItem({
        boardId: tasks.boardId,
        name: t.name,
        values: {
          [tasks.columns.status]: value.status(t.status),
          [tasks.columns.owner]: value.people(people.requester),
          [tasks.columns.timeline]: value.timeline(start, end),
          [tasks.columns.ecr]: value.links(ecrId),
          ...(previous ? { [tasks.columns.dependency]: value.links(previous) } : {}),
        },
      });
      taskIds.push(taskId);
      taskCount++;
      start = end;
    }
    if (taskIds.length) await api.changeColumnValues(ecr.boardId, ecrId, { [c.tasks]: value.links(...taskIds) });
  }
  return { ecrCount: SEED_ECRS.length, taskCount, snapshotRows };
}
