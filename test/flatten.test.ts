import { describe, expect, it } from 'vitest';
import { appendDailySnapshot, columnMapFrom, flattenItem, outputColumns, upsertRows } from '../src/extract/flatten.js';
import { parseCsv, toCsv } from '../src/lib/csv.js';
import type { Item } from '../src/monday/types.js';

const item: Item = {
  id: '101',
  name: 'ECR-0001 [FAKE] Widen, "slot"',
  updated_at: '2026-12-14T09:12:44Z',
  group: { id: 'topics', title: 'Open' },
  board: { id: '1', name: 'Change Requests' },
  column_values: [
    { id: 'ecr_status', type: 'status', text: 'Triage', value: '{"index":4}' },
    { id: 'ecr_cost_impact', type: 'numbers', text: '12500', value: '"12500"' },
    { id: 'ecr_tasks', type: 'board_relation', text: null, value: null, linked_item_ids: ['201', '202'], display_value: 'A, B' },
  ],
};
const columns = columnMapFrom({ status: 'ecr_status', costImpact: 'ecr_cost_impact', tasks: 'ecr_tasks', approver: 'ecr_approver' });

describe('flattenItem', () => {
  it('maps config keys to snake_case output columns', () => {
    expect(outputColumns(columns)).toEqual(['item_id', 'board', 'group', 'name', 'updated_at', 'status', 'cost_impact', 'tasks', 'approver']);
  });

  it('uses text values, relation IDs, and blanks for missing columns', () => {
    expect(flattenItem(item, columns)).toEqual({
      item_id: '101',
      board: 'Change Requests',
      group: 'Open',
      name: 'ECR-0001 [FAKE] Widen, "slot"',
      updated_at: '2026-12-14T09:12:44Z',
      status: 'Triage',
      cost_impact: '12500',
      tasks: '201;202',
      approver: '',
    });
  });

  it('round-trips through CSV with quoting', () => {
    const row = flattenItem(item, columns);
    expect(parseCsv(toCsv([row], outputColumns(columns)))).toEqual([row]);
  });
});

describe('incremental merge', () => {
  it('replaces rows with the same item_id and keeps the rest', () => {
    const merged = upsertRows(
      [{ item_id: '1', status: 'Triage' }, { item_id: '2', status: 'Closed' }],
      [{ item_id: '1', status: 'In Review' }, { item_id: '3', status: 'Submitted' }],
    );
    expect(merged).toEqual([
      { item_id: '1', status: 'In Review' },
      { item_id: '2', status: 'Closed' },
      { item_id: '3', status: 'Submitted' },
    ]);
  });
});

describe('appendDailySnapshot', () => {
  const history = [{ snapshot_date: '2026-12-14', item_id: '1', status: 'Triage' }];

  it('appends one row per ECR for today', () => {
    const out = appendDailySnapshot(history, [{ item_id: '1', status: 'In Review' }], '2026-12-15');
    expect(out).toEqual([...history, { snapshot_date: '2026-12-15', item_id: '1', status: 'In Review' }]);
  });

  it('is idempotent when run twice on the same day', () => {
    const once = appendDailySnapshot(history, [{ item_id: '1', status: 'In Review' }], '2026-12-15');
    const twice = appendDailySnapshot(once, [{ item_id: '1', status: 'Awaiting Approval' }], '2026-12-15');
    expect(twice).toHaveLength(2);
    expect(twice[1]).toEqual({ snapshot_date: '2026-12-15', item_id: '1', status: 'Awaiting Approval' });
  });
});
