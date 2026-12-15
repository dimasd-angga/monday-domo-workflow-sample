import { z } from 'zod';

export const ColumnValueSchema = z.object({
  id: z.string(),
  type: z.string(),
  text: z.string().nullable(),
  value: z.string().nullable(),
  linked_item_ids: z.array(z.string()).optional(),
  display_value: z.string().optional(),
});

export const ItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  updated_at: z.string(),
  group: z.object({ id: z.string(), title: z.string() }),
  board: z.object({ id: z.string(), name: z.string() }),
  column_values: z.array(ColumnValueSchema),
});

export type ColumnValue = z.infer<typeof ColumnValueSchema>;
export type Item = z.infer<typeof ItemSchema>;

/** Values accepted by change_multiple_column_values / create_item, per column type. */
export type ColumnValueInput =
  | string
  | { label: string }
  | { personsAndTeams: { id: number; kind: 'person' }[] }
  | { date: string }
  | { item_ids: number[] }
  | { from: string; to: string };

export type ColumnValuesInput = Record<string, ColumnValueInput>;

export interface ItemsPageOptions {
  columnIds: string[];
  /** Only items updated on or after this ISO date (YYYY-MM-DD). */
  updatedSince?: string;
  pageSize?: number;
}

/** The Monday.com operations this project needs. Live = GraphQL, mock = in-memory store. */
export interface MondayApi {
  getItems(ids: string[]): Promise<Item[]>;
  changeColumnValues(boardId: string, itemId: string, values: ColumnValuesInput): Promise<void>;
  createItem(input: { boardId: string; groupId?: string; name: string; values: ColumnValuesInput }): Promise<string>;
  createUpdate(itemId: string, body: string): Promise<void>;
  itemsPages(boardId: string, options: ItemsPageOptions): AsyncGenerator<Item[]>;
}
