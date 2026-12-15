import type { Row } from '../lib/csv.js';
import type { Item } from '../monday/types.js';

/** Output column name → Monday.com column ID. Names are the config keys in snake_case. */
export type ColumnMap = Record<string, string>;

export const BASE_COLUMNS = ['item_id', 'board', 'group', 'name', 'updated_at'] as const;

const RELATION_TYPES = new Set(['board_relation', 'dependency']);

export function snakeCase(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export function columnMapFrom(columns: Record<string, string>): ColumnMap {
  return Object.fromEntries(Object.entries(columns).map(([key, id]) => [snakeCase(key), id]));
}

/**
 * One row per item. Columns use the `text` value, except relation columns, which use the
 * linked item IDs (";"-separated) so Domo can join on IDs instead of display names.
 */
export function flattenItem(item: Item, columns: ColumnMap): Row {
  const row: Row = {
    item_id: item.id,
    board: item.board.name,
    group: item.group.title,
    name: item.name,
    updated_at: item.updated_at,
  };
  for (const [name, columnId] of Object.entries(columns)) {
    const cv = item.column_values.find((c) => c.id === columnId);
    if (!cv) row[name] = '';
    else if (RELATION_TYPES.has(cv.type)) row[name] = (cv.linked_item_ids ?? []).join(';');
    else row[name] = cv.text ?? cv.display_value ?? '';
  }
  return row;
}

export function outputColumns(columns: ColumnMap): string[] {
  return [...BASE_COLUMNS, ...Object.keys(columns)];
}

/** Incremental merge: rows from this run replace earlier rows with the same item_id. */
export function upsertRows(existing: Row[], fresh: Row[]): Row[] {
  const byId = new Map(existing.map((r) => [r.item_id, r]));
  for (const r of fresh) byId.set(r.item_id, r);
  return [...byId.values()].sort((a, b) => Number(a.item_id) - Number(b.item_id));
}

/** Replaces any rows already taken today, so re-running the extractor on the same day stays idempotent. */
export function appendDailySnapshot(history: Row[], ecrRows: Row[], today: string, statusColumn = 'status'): Row[] {
  const kept = history.filter((r) => r.snapshot_date !== today);
  const todays = ecrRows.map((r) => ({ snapshot_date: today, item_id: r.item_id ?? '', status: r[statusColumn] ?? '' }));
  return [...kept, ...todays];
}
