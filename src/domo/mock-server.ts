import { serve, type ServerType } from '@hono/node-server';
import { Hono } from 'hono';
import { parseCsv } from '../lib/csv.js';

interface MockDataSet {
  id: string;
  name: string;
  columns: string[];
  rows: string[][];
}

/**
 * A local stand-in for Domo's DataSet API, following the same contract as DomoClient
 * expects from the real one. Used by the demo and tests when there is no Domo instance.
 */
export function createMockDomoApp(credentials: { clientId: string; clientSecret: string }) {
  const datasets = new Map<string, MockDataSet>();
  const token = 'mock-domo-token';
  const app = new Hono();

  app.post('/oauth/token', async (c) => {
    const expected = `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64')}`;
    const form = new URLSearchParams(await c.req.text());
    if (c.req.header('Authorization') !== expected) return c.json({ error: 'invalid_client' }, 401);
    if (form.get('grant_type') !== 'client_credentials' || form.get('scope') !== 'data') {
      return c.json({ error: 'invalid_request' }, 400);
    }
    return c.json({ access_token: token, token_type: 'bearer', expires_in: 3600, scope: 'data' });
  });

  app.use('/v1/*', async (c, next) => {
    if (c.req.header('Authorization') !== `Bearer ${token}`) return c.json({ status: 401, message: 'Unauthorized' }, 401);
    await next();
  });

  app.get('/v1/datasets', (c) => {
    const nameLike = (c.req.query('nameLike') ?? '').toLowerCase();
    const list = [...datasets.values()]
      .filter((d) => d.name.toLowerCase().includes(nameLike))
      .map((d) => ({ id: d.id, name: d.name, rows: d.rows.length, columns: d.columns.length }));
    return c.json(list);
  });

  app.post('/v1/datasets', async (c) => {
    const body = (await c.req.json()) as { name: string; schema: { columns: { name: string }[] } };
    const id = crypto.randomUUID();
    datasets.set(id, { id, name: body.name, columns: body.schema.columns.map((col) => col.name), rows: [] });
    return c.json({ id, name: body.name, rows: 0, columns: body.schema.columns.length }, 201);
  });

  app.put('/v1/datasets/:id/data', async (c) => {
    const ds = datasets.get(c.req.param('id'));
    if (!ds) return c.json({ status: 404, message: 'DataSet not found' }, 404);
    if (c.req.header('Content-Type') !== 'text/csv') return c.json({ status: 415, message: 'Expected text/csv' }, 415);
    const headerless = `${ds.columns.join(',')}\n${await c.req.text()}`;
    const rows = parseCsv(headerless).map((r) => ds.columns.map((col) => r[col] ?? ''));
    ds.rows = c.req.query('updateMethod') === 'APPEND' ? [...ds.rows, ...rows] : rows;
    return c.body(null, 204);
  });

  return { app, datasets };
}

export async function startMockDomo(credentials: { clientId: string; clientSecret: string }) {
  const { app, datasets } = createMockDomoApp(credentials);
  const server: ServerType = await new Promise((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0 }, () => resolve(s));
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}`, datasets, close: () => server.close() };
}
