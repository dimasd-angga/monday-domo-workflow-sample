import { z } from 'zod';
import type { Logger } from '../lib/logger.js';

/**
 * Domo public API, DataSet endpoints. Checked against Domo's official SDKs
 * (domoinc/domo-python-sdk, domoinc/domo-java-sdk):
 *   POST /oauth/token            Basic auth, grant_type=client_credentials, scope=data
 *   GET  /v1/datasets?nameLike=  list (max 50 per page)
 *   POST /v1/datasets            create { name, description, rows, schema: { columns } }
 *   PUT  /v1/datasets/{id}/data?updateMethod=REPLACE|APPEND   text/csv, no header row
 */

const TokenSchema = z.object({ access_token: z.string(), expires_in: z.number().optional() });
const DataSetSchema = z.object({ id: z.string(), name: z.string() });

export interface DomoClientOptions {
  host: string;
  clientId: string;
  clientSecret: string;
  logger: Logger;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export class DomoClient {
  private token?: { value: string; expiresAt: number };
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: DomoClientOptions) {
    this.fetchImpl = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async findDataSet(name: string): Promise<string | undefined> {
    const res = await this.call(`/v1/datasets?nameLike=${encodeURIComponent(name)}&limit=50`, { method: 'GET' });
    const list = z.array(DataSetSchema).parse(await res.json());
    return list.find((d) => d.name === name)?.id;
  }

  async createDataSet(name: string, columns: string[], description: string): Promise<string> {
    const res = await this.call('/v1/datasets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        description,
        rows: 0,
        // Everything lands as STRING in the raw layer; Magic ETL's Alter Columns does the typing.
        schema: { columns: columns.map((c) => ({ type: 'STRING', name: c })) },
      }),
    });
    return DataSetSchema.parse(await res.json()).id;
  }

  async importCsv(dataSetId: string, csvWithoutHeader: string, updateMethod: 'REPLACE' | 'APPEND' = 'REPLACE'): Promise<void> {
    await this.call(`/v1/datasets/${dataSetId}/data?updateMethod=${updateMethod}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/csv' },
      body: csvWithoutHeader,
    });
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
    const basic = Buffer.from(`${this.opts.clientId}:${this.opts.clientSecret}`).toString('base64');
    const res = await this.fetchImpl(`${this.opts.host}/oauth/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'data' }),
    });
    if (!res.ok) throw new Error(`Domo token request failed: HTTP ${res.status} ${await res.text()}`);
    const body = TokenSchema.parse(await res.json());
    const ttlMs = ((body.expires_in ?? 3600) - 60) * 1000;
    this.token = { value: body.access_token, expiresAt: Date.now() + ttlMs };
    return body.access_token;
  }

  private async call(path: string, init: RequestInit): Promise<Response> {
    const maxRetries = this.opts.maxRetries ?? 5;
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl(`${this.opts.host}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${await this.accessToken()}`, Accept: 'application/json' },
      });
      if (res.status === 429 && attempt < maxRetries) {
        const hint = Number(res.headers.get('Retry-After'));
        const delay = Math.max(Number.isFinite(hint) ? hint * 1000 : 0, 1000 * 2 ** attempt);
        this.opts.logger.warn({ path, attempt: attempt + 1, delayMs: delay }, 'domo rate limited, backing off');
        await this.sleep(delay);
        continue;
      }
      if (res.status === 401 && this.token && attempt === 0) {
        this.token = undefined;
        continue;
      }
      if (!res.ok) throw new Error(`Domo ${init.method} ${path} failed: HTTP ${res.status} ${await res.text()}`);
      return res;
    }
  }
}
