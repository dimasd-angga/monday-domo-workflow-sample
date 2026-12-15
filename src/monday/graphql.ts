import { z } from 'zod';
import type { Logger } from '../lib/logger.js';

const GraphQLErrorSchema = z.object({
  message: z.string(),
  extensions: z
    .object({
      code: z.string().optional(),
      retry_in_seconds: z.number().optional(),
      error_data: z.object({ retry_in_seconds: z.number().optional() }).passthrough().optional(),
    })
    .passthrough()
    .optional(),
});

const ResponseSchema = z.object({
  data: z.unknown().optional(),
  errors: z.array(GraphQLErrorSchema).optional(),
});

type GraphQLError = z.infer<typeof GraphQLErrorSchema>;

const RETRYABLE_CODES = new Set(['COMPLEXITY_BUDGET_EXHAUSTED', 'RateLimitExceeded', 'maxConcurrencyExceeded']);

export class MondayApiError extends Error {
  constructor(
    message: string,
    readonly errors: GraphQLError[] = [],
  ) {
    super(message);
  }
}

export interface GraphQLClientOptions {
  token: string;
  apiVersion: string;
  logger: Logger;
  url?: string;
  fetch?: typeof fetch;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class GraphQLClient {
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: GraphQLClientOptions) {
    this.url = opts.url ?? 'https://api.monday.com/v2';
    this.fetchImpl = opts.fetch ?? fetch;
    this.maxRetries = opts.maxRetries ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 1000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async request<T>(query: string, variables: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: {
          Authorization: this.opts.token,
          'API-Version': this.opts.apiVersion,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, variables }),
      });

      const body = ResponseSchema.parse(await res.json().catch(() => ({})));
      const retryHint = res.status === 429 ? retryAfterSeconds(res, body.errors) : retryHintFromErrors(body.errors);

      if (retryHint !== undefined) {
        if (attempt >= this.maxRetries) throw new MondayApiError('Rate limited: retries exhausted', body.errors);
        const backoff = this.baseDelayMs * 2 ** attempt;
        const delay = Math.max(retryHint * 1000, backoff);
        this.opts.logger.warn({ attempt: attempt + 1, delayMs: delay, status: res.status }, 'monday rate limited, backing off');
        await this.sleep(delay);
        continue;
      }

      if (!res.ok || body.errors?.length) {
        const message = body.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`;
        throw new MondayApiError(message, body.errors);
      }
      return schema.parse(body.data);
    }
  }
}

function retryHintFromErrors(errors: GraphQLError[] | undefined): number | undefined {
  const err = errors?.find((e) => e.extensions?.code && RETRYABLE_CODES.has(e.extensions.code));
  if (!err) return undefined;
  return err.extensions?.retry_in_seconds ?? err.extensions?.error_data?.retry_in_seconds ?? 0;
}

function retryAfterSeconds(res: Response, errors: GraphQLError[] | undefined): number {
  const header = Number(res.headers.get('Retry-After'));
  if (Number.isFinite(header) && header > 0) return header;
  return retryHintFromErrors(errors) ?? 0;
}
