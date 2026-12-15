import { describe, expect, it, vi } from 'vitest';
import { GraphQLClient, MondayApiError } from '../src/monday/graphql.js';
import { LiveMondayApi } from '../src/monday/live.js';
import { fixture, silentLogger } from './helpers.js';

interface Sent {
  query: string;
  variables: Record<string, unknown>;
  headers: Headers;
}

function fakeFetch(responses: { status?: number; body: unknown; headers?: Record<string, string> }[]) {
  const sent: Sent[] = [];
  const impl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
    sent.push({ ...body, headers: new Headers(init?.headers) });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: next.headers });
  });
  return { impl: impl as unknown as typeof fetch, sent };
}

function client(fetchImpl: typeof fetch, sleep = vi.fn(async (ms: number) => void ms)) {
  return {
    sleep,
    gql: new GraphQLClient({ token: 'test-token', apiVersion: '2026-10', logger: silentLogger, fetch: fetchImpl, sleep, baseDelayMs: 100 }),
  };
}

describe('items_page pagination', () => {
  it('follows the cursor through next_items_page and requests only the given columns', async () => {
    const { impl, sent } = fakeFetch([{ body: fixture('items_page_first') }, { body: fixture('next_items_page') }]);
    const api = new LiveMondayApi(client(impl).gql, silentLogger);

    const pages = [];
    for await (const page of api.itemsPages('9000000001', { columnIds: ['ecr_status', 'ecr_cost_impact'] })) pages.push(page);

    expect(pages.map((p) => p.map((i) => i.id))).toEqual([['9100000001', '9100000002'], ['9100000003']]);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.query).toContain('items_page(');
    expect(sent[0]!.query).toContain('complexity { before after query }');
    expect(sent[0]!.variables).toMatchObject({ boardId: '9000000001', columnIds: ['ecr_status', 'ecr_cost_impact'], queryParams: null });
    expect(sent[1]!.query).toContain('next_items_page(');
    expect(sent[1]!.variables).toMatchObject({ cursor: 'MSw5MDAwMDAwMDAxLGl0ZW1zX3BhZ2UsMiw=' });
  });

  it('filters by last update date in incremental mode', async () => {
    const { impl, sent } = fakeFetch([{ body: { data: { complexity: { before: 1, after: 1, query: 1 }, boards: [{ items_page: { cursor: null, items: [] } }] } } }]);
    const api = new LiveMondayApi(client(impl).gql, silentLogger);
    for await (const _ of api.itemsPages('9000000001', { columnIds: [], updatedSince: '2026-12-14' })) void _;
    expect(sent[0]!.variables.queryParams).toEqual({
      rules: [{ column_id: '__last_updated__', compare_value: ['EXACT', '2026-12-14'], compare_attribute: 'UPDATED_AT', operator: 'greater_than_or_equals' }],
    });
  });

  it('pins the API version and sends the token', async () => {
    const { impl, sent } = fakeFetch([{ body: { data: { items: [] } } }]);
    await new LiveMondayApi(client(impl).gql, silentLogger).getItems(['1']);
    expect(sent[0]!.headers.get('API-Version')).toBe('2026-10');
    expect(sent[0]!.headers.get('Authorization')).toBe('test-token');
  });
});

describe('rate limits', () => {
  it('waits for retry_in_seconds on COMPLEXITY_BUDGET_EXHAUSTED, then retries', async () => {
    const { impl } = fakeFetch([{ status: 429, body: fixture('complexity_exhausted') }, { body: { data: { items: [] } } }]);
    const { gql, sleep } = client(impl);
    await new LiveMondayApi(gql, silentLogger).getItems(['1']);
    expect(sleep).toHaveBeenCalledWith(7000);
  });

  it('respects Retry-After on HTTP 429 and backs off exponentially when no hint is larger', async () => {
    const { impl } = fakeFetch([
      { status: 429, body: {}, headers: { 'Retry-After': '2' } },
      { status: 429, body: {} },
      { body: { data: { items: [] } } },
    ]);
    const { gql, sleep } = client(impl);
    await new LiveMondayApi(gql, silentLogger).getItems(['1']);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 200]);
  });

  it('gives up after maxRetries', async () => {
    const responses = Array.from({ length: 7 }, () => ({ status: 429, body: fixture('complexity_exhausted') }));
    const { impl } = fakeFetch(responses);
    await expect(new LiveMondayApi(client(impl).gql, silentLogger).getItems(['1'])).rejects.toBeInstanceOf(MondayApiError);
  });

  it('surfaces GraphQL errors that are not rate limits', async () => {
    const { impl } = fakeFetch([{ body: { errors: [{ message: 'Column not found', extensions: { code: 'InvalidColumnIdException' } }] } }]);
    await expect(new LiveMondayApi(client(impl).gql, silentLogger).getItems(['1'])).rejects.toThrow('Column not found');
  });
});
