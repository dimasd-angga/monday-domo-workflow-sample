import type { ColumnValueInput, Item } from './types.js';

export const value = {
  status: (label: string): ColumnValueInput => ({ label }),
  people: (...userIds: string[]): ColumnValueInput => ({
    personsAndTeams: userIds.map((id) => ({ id: Number(id), kind: 'person' as const })),
  }),
  date: (isoDate: string): ColumnValueInput => ({ date: isoDate }),
  number: (n: number): ColumnValueInput => String(n),
  text: (s: string): ColumnValueInput => s,
  links: (...itemIds: string[]): ColumnValueInput => ({ item_ids: itemIds.map(Number) }),
  timeline: (from: string, to: string): ColumnValueInput => ({ from, to }),
};

export function columnText(item: Item, columnId: string): string {
  return item.column_values.find((c) => c.id === columnId)?.text ?? '';
}

export function linkedItemIds(item: Item, columnId: string): string[] {
  return item.column_values.find((c) => c.id === columnId)?.linked_item_ids ?? [];
}

export function columnNumber(item: Item, columnId: string): number | undefined {
  const text = columnText(item, columnId).replace(/[^0-9.-]/g, '');
  if (text === '') return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}
