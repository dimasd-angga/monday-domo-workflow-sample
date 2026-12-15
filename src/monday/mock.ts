import type { BoardsConfig } from '../config/boards.js';
import type { ColumnValueInput, ColumnValuesInput, Item, ItemsPageOptions, MondayApi } from './types.js';

/** What a Monday.com webhook would send for a column change (subset we use). */
export interface ColumnChangeEvent {
  type: 'update_column_value';
  triggerUuid: string;
  boardId: number;
  pulseId: number;
  columnId: string;
  value: { label: { text: string } } | null;
}

type Listener = (event: ColumnChangeEvent) => void;

/**
 * In-memory stand-in for a Monday.com account. It starts empty and is filled by the same
 * seeding code as the live setup. Items are stored in the same shape the
 * GraphQL API returns, and status changes emit webhook-like events, so the service and
 * extractor run unchanged against it.
 */
export class MockMondayApi implements MondayApi {
  private readonly items = new Map<string, Item>();
  private readonly listeners: Listener[] = [];
  private readonly statusColumns: Set<string>;
  private readonly boardNames: Record<string, string>;
  private readonly groupTitles: Record<string, string>;
  private nextId = 5_000_000_000;
  private eventSeq = 0;
  readonly updates: { itemId: string; body: string }[] = [];

  constructor(
    private readonly boards: BoardsConfig,
    /** user id → display name, used to render People columns. */
    private readonly users: Record<string, string>,
  ) {
    this.statusColumns = new Set([boards.ecr.columns.status, boards.tasks.columns.status]);
    this.boardNames = {
      [boards.ecr.boardId]: 'Change Requests',
      [boards.tasks.boardId]: 'Implementation Tasks',
      [boards.parts.boardId]: 'Parts',
    };
    this.groupTitles = { [boards.ecr.groups.open]: 'Open', [boards.ecr.groups.closed]: 'Closed' };
  }

  onColumnChange(listener: Listener): void {
    this.listeners.push(listener);
  }

  async getItems(ids: string[]): Promise<Item[]> {
    return ids.flatMap((id) => {
      const item = this.items.get(id);
      return item ? [structuredClone(item)] : [];
    });
  }

  async changeColumnValues(boardId: string, itemId: string, values: ColumnValuesInput): Promise<void> {
    const item = this.items.get(itemId);
    if (!item || item.board.id !== boardId) throw new Error(`Item ${itemId} not found on board ${boardId}`);
    for (const [columnId, input] of Object.entries(values)) this.setColumn(item, columnId, input);
    item.updated_at = new Date().toISOString();
  }

  async createItem(input: { boardId: string; groupId?: string; name: string; values: ColumnValuesInput }): Promise<string> {
    const id = String(this.nextId++);
    const groupId = input.groupId ?? (input.boardId === this.boards.ecr.boardId ? this.boards.ecr.groups.open : 'topics');
    const item: Item = {
      id,
      name: input.name,
      updated_at: new Date().toISOString(),
      group: { id: groupId, title: (input.boardId === this.boards.ecr.boardId && this.groupTitles[groupId]) || 'Main' },
      board: { id: input.boardId, name: this.boardNames[input.boardId] ?? 'Board' },
      column_values: [],
    };
    this.items.set(id, item);
    for (const [columnId, value] of Object.entries(input.values)) this.setColumn(item, columnId, value, false);
    return id;
  }

  async createUpdate(itemId: string, body: string): Promise<void> {
    this.updates.push({ itemId, body });
  }

  async *itemsPages(boardId: string, options: ItemsPageOptions): AsyncGenerator<Item[]> {
    const pageSize = options.pageSize ?? 100;
    const matching = [...this.items.values()]
      .filter((i) => i.board.id === boardId)
      .filter((i) => !options.updatedSince || i.updated_at.slice(0, 10) >= options.updatedSince)
      .map((i) => ({ ...structuredClone(i), column_values: i.column_values.filter((c) => options.columnIds.includes(c.id)) }));
    for (let i = 0; i < matching.length; i += pageSize) yield matching.slice(i, i + pageSize);
  }

  private setColumn(item: Item, columnId: string, input: ColumnValueInput, emit = true): void {
    const rendered = this.render(input);
    const existing = item.column_values.find((c) => c.id === columnId);
    const next = { id: columnId, type: rendered.type, text: rendered.text, value: JSON.stringify(input), ...rendered.extra };
    if (existing) Object.assign(existing, next);
    else item.column_values.push(next);

    if (emit && this.statusColumns.has(columnId) && typeof input === 'object' && 'label' in input) {
      const event: ColumnChangeEvent = {
        type: 'update_column_value',
        triggerUuid: `mock-${++this.eventSeq}-${item.id}`,
        boardId: Number(item.board.id),
        pulseId: Number(item.id),
        columnId,
        value: { label: { text: input.label } },
      };
      for (const l of this.listeners) l(event);
    }
  }

  private render(input: ColumnValueInput): {
    type: string;
    text: string;
    extra?: { linked_item_ids: string[]; display_value: string };
  } {
    if (typeof input === 'string') return { type: 'text', text: input };
    if ('label' in input) return { type: 'status', text: input.label };
    if ('date' in input) return { type: 'date', text: input.date };
    if ('from' in input) return { type: 'timeline', text: `${input.from} - ${input.to}` };
    if ('personsAndTeams' in input) {
      return { type: 'people', text: input.personsAndTeams.map((p) => this.users[String(p.id)] ?? String(p.id)).join(', ') };
    }
    const ids = input.item_ids.map(String);
    const names = ids.map((id) => this.items.get(id)?.name ?? id).join(', ');
    return { type: 'board_relation', text: '', extra: { linked_item_ids: ids, display_value: names } };
  }
}
