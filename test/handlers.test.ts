import { describe, expect, it } from 'vitest';
import { createEventHandler, rollUpTasks } from '../src/service/handlers.js';
import { columnText, linkedItemIds, value } from '../src/monday/values.js';
import { boards, mockContext } from './helpers.js';

const { ecr, tasks } = boards;

async function newEcr(api: Awaited<ReturnType<typeof mockContext>>['api'], cost?: number) {
  return api.createItem({
    boardId: ecr.boardId,
    name: 'ECR test',
    values: {
      [ecr.columns.status]: value.status('In Review'),
      ...(cost === undefined ? {} : { [ecr.columns.costImpact]: value.number(cost) }),
    },
  });
}

const statusEvent = (boardId: string, pulseId: string, columnId: string) => ({
  type: 'update_column_value',
  triggerUuid: `t-${Math.random()}`,
  boardId,
  pulseId,
  columnId,
});

describe('approval routing', () => {
  it.each([
    [9_999, 'Alex Manager (fake)'],
    [10_000, 'Dana Director (fake)'],
  ])('cost %d goes to %s, due in 3 working days', async (cost, approver) => {
    const { api, ctx } = await mockContext('2026-12-18'); // a Friday
    const id = await newEcr(api, cost);
    await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.status]: value.status('Awaiting Approval') });
    await createEventHandler(ctx)(statusEvent(ecr.boardId, id, ecr.columns.status));

    const [item] = await api.getItems([id]);
    expect(columnText(item!, ecr.columns.approver)).toBe(approver);
    expect(columnText(item!, ecr.columns.approvalDue)).toBe('2026-12-23');
  });

  it('writes an actionable Sync Status when Cost Impact is missing', async () => {
    const { api, ctx } = await mockContext();
    const id = await newEcr(api);
    await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.status]: value.status('Awaiting Approval') });
    await createEventHandler(ctx)(statusEvent(ecr.boardId, id, ecr.columns.status));

    const [item] = await api.getItems([id]);
    expect(columnText(item!, ecr.columns.syncStatus)).toMatch(/^action needed .*Cost Impact is empty/);
    expect(columnText(item!, ecr.columns.approver)).toBe('');
  });

  it('acts on the refetched status, not the payload', async () => {
    const { api, ctx } = await mockContext();
    const id = await newEcr(api, 5_000);
    // The item already moved on (In Review) by the time the event is processed.
    await createEventHandler(ctx)({ ...statusEvent(ecr.boardId, id, ecr.columns.status), value: { label: { text: 'Awaiting Approval' } } });
    const [item] = await api.getItems([id]);
    expect(columnText(item!, ecr.columns.approver)).toBe('');
  });
});

describe('approval outcome', () => {
  it('Approved creates three dependent tasks linked to the ECR, once', async () => {
    const { api, ctx } = await mockContext();
    const id = await newEcr(api, 5_000);
    await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.status]: value.status('Approved') });
    const handle = createEventHandler(ctx);
    await handle(statusEvent(ecr.boardId, id, ecr.columns.status));

    const [item] = await api.getItems([id]);
    const taskIds = linkedItemIds(item!, ecr.columns.tasks);
    expect(taskIds).toHaveLength(3);
    expect(columnText(item!, ecr.columns.status)).toBe('In Implementation');
    expect(columnText(item!, ecr.columns.approvalDate)).toBe('2026-12-15');

    const created = await api.getItems(taskIds);
    expect(created.map((t) => t.name.split(' (')[0])).toEqual(['Update drawing', 'Update BOM', 'Notify supplier']);
    expect(created.every((t) => linkedItemIds(t, tasks.columns.ecr)[0] === id)).toBe(true);
    expect(linkedItemIds(created[1]!, tasks.columns.dependency)).toEqual([taskIds[0]]);
    expect(linkedItemIds(created[2]!, tasks.columns.dependency)).toEqual([taskIds[1]]);

    // A second Approved event (e.g. status toggled back and forth) must not duplicate tasks.
    await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.status]: value.status('Approved') });
    await handle(statusEvent(ecr.boardId, id, ecr.columns.status));
    const [again] = await api.getItems([id]);
    expect(linkedItemIds(again!, ecr.columns.tasks)).toEqual(taskIds);
  });

  it('Rejected posts an update for the requester', async () => {
    const { api, ctx } = await mockContext();
    const id = await newEcr(api, 5_000);
    await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.status]: value.status('Rejected') });
    await createEventHandler(ctx)(statusEvent(ecr.boardId, id, ecr.columns.status));
    expect(api.updates).toEqual([{ itemId: id, body: expect.stringContaining('rejected') }]);
  });
});

describe('task rollup', () => {
  async function approvedEcr() {
    const { api, ctx } = await mockContext();
    const id = await newEcr(api, 5_000);
    await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.status]: value.status('Approved') });
    await createEventHandler(ctx)(statusEvent(ecr.boardId, id, ecr.columns.status));
    const [item] = await api.getItems([id]);
    return { api, ctx, id, taskIds: linkedItemIds(item!, ecr.columns.tasks) };
  }
  const ecrStatus = async (api: Awaited<ReturnType<typeof mockContext>>['api'], id: string) =>
    columnText((await api.getItems([id]))[0]!, ecr.columns.status);

  it('moves the ECR to Verification only when every linked task is Done', async () => {
    const { api, ctx, id, taskIds } = await approvedEcr();
    const handle = createEventHandler(ctx);
    for (const [i, taskId] of taskIds.entries()) {
      await api.changeColumnValues(tasks.boardId, taskId, { [tasks.columns.status]: value.status('Done') });
      await handle(statusEvent(tasks.boardId, taskId, tasks.columns.status));
      expect(await ecrStatus(api, id)).toBe(i === taskIds.length - 1 ? 'Verification' : 'In Implementation');
    }
  });

  it('ignores task changes that are not Done', async () => {
    const { api, ctx, id, taskIds } = await approvedEcr();
    await api.changeColumnValues(tasks.boardId, taskIds[0]!, { [tasks.columns.status]: value.status('Stuck') });
    await createEventHandler(ctx)(statusEvent(tasks.boardId, taskIds[0]!, tasks.columns.status));
    expect(await ecrStatus(api, id)).toBe('In Implementation');
  });

  it('leaves an ECR that is not In Implementation alone', async () => {
    const { api, ctx, id, taskIds } = await approvedEcr();
    for (const t of taskIds) await api.changeColumnValues(tasks.boardId, t, { [tasks.columns.status]: value.status('Done') });
    await api.changeColumnValues(ecr.boardId, id, { [ecr.columns.status]: value.status('Closed') });
    expect(await rollUpTasks(ctx, id)).toBeUndefined();
    expect(await ecrStatus(api, id)).toBe('Closed');
  });
});
