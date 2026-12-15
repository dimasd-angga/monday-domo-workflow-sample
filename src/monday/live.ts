import { z } from 'zod';
import type { Logger } from '../lib/logger.js';
import type { GraphQLClient } from './graphql.js';
import { ItemSchema, type ColumnValuesInput, type Item, type ItemsPageOptions, type MondayApi } from './types.js';

const ITEM_FIELDS = `
  id name updated_at
  group { id title }
  board { id name }
  column_values(ids: $columnIds) {
    id type text value
    ... on BoardRelationValue { linked_item_ids display_value }
    ... on DependencyValue { linked_item_ids display_value }
    ... on MirrorValue { display_value }
  }`;

const ComplexitySchema = z.object({ before: z.number(), after: z.number(), query: z.number() });
const PageSchema = z.object({ cursor: z.string().nullable(), items: z.array(ItemSchema) });

export class LiveMondayApi implements MondayApi {
  constructor(
    private readonly gql: GraphQLClient,
    private readonly logger: Logger,
  ) {}

  async getItems(ids: string[]): Promise<Item[]> {
    if (ids.length === 0) return [];
    const data = await this.gql.request(
      `query ($ids: [ID!], $columnIds: [String!]) { items(ids: $ids, limit: 100) { ${ITEM_FIELDS} } }`,
      { ids, columnIds: null },
      z.object({ items: z.array(ItemSchema) }),
    );
    return data.items;
  }

  async changeColumnValues(boardId: string, itemId: string, values: ColumnValuesInput): Promise<void> {
    await this.gql.request(
      `mutation ($boardId: ID!, $itemId: ID!, $values: JSON!) {
        change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $values) { id }
      }`,
      { boardId, itemId, values: JSON.stringify(values) },
      z.unknown(),
    );
  }

  async createItem(input: { boardId: string; groupId?: string; name: string; values: ColumnValuesInput }): Promise<string> {
    const data = await this.gql.request(
      `mutation ($boardId: ID!, $groupId: String, $name: String!, $values: JSON) {
        create_item(board_id: $boardId, group_id: $groupId, item_name: $name, column_values: $values) { id }
      }`,
      { boardId: input.boardId, groupId: input.groupId ?? null, name: input.name, values: JSON.stringify(input.values) },
      z.object({ create_item: z.object({ id: z.string() }) }),
    );
    return data.create_item.id;
  }

  async createUpdate(itemId: string, body: string): Promise<void> {
    await this.gql.request(
      `mutation ($itemId: ID!, $body: String!) { create_update(item_id: $itemId, body: $body) { id } }`,
      { itemId, body },
      z.unknown(),
    );
  }

  async *itemsPages(boardId: string, options: ItemsPageOptions): AsyncGenerator<Item[]> {
    const limit = options.pageSize ?? 100;
    const queryParams = options.updatedSince
      ? {
          rules: [
            {
              column_id: '__last_updated__',
              compare_value: ['EXACT', options.updatedSince],
              compare_attribute: 'UPDATED_AT',
              operator: 'greater_than_or_equals',
            },
          ],
        }
      : null;

    const first = await this.gql.request(
      `query ($boardId: ID!, $limit: Int!, $queryParams: ItemsQuery, $columnIds: [String!]) {
        complexity { before after query }
        boards(ids: [$boardId]) { items_page(limit: $limit, query_params: $queryParams) { cursor items { ${ITEM_FIELDS} } } }
      }`,
      { boardId, limit, queryParams, columnIds: options.columnIds },
      z.object({ complexity: ComplexitySchema, boards: z.array(z.object({ items_page: PageSchema })) }),
    );
    this.logComplexity(boardId, 1, first.complexity);
    const page = first.boards[0]?.items_page;
    if (!page) throw new Error(`Board ${boardId} not found`);
    yield page.items;

    let cursor = page.cursor;
    for (let n = 2; cursor; n++) {
      const next = await this.gql.request(
        `query ($cursor: String!, $limit: Int!, $columnIds: [String!]) {
          complexity { before after query }
          next_items_page(cursor: $cursor, limit: $limit) { cursor items { ${ITEM_FIELDS} } }
        }`,
        { cursor, limit, columnIds: options.columnIds },
        z.object({ complexity: ComplexitySchema, next_items_page: PageSchema }),
      );
      this.logComplexity(boardId, n, next.complexity);
      yield next.next_items_page.items;
      cursor = next.next_items_page.cursor;
    }
  }

  private logComplexity(boardId: string, page: number, c: z.infer<typeof ComplexitySchema>): void {
    this.logger.info({ boardId, page, cost: c.query, budgetBefore: c.before, budgetAfter: c.after }, 'monday query complexity');
  }
}
