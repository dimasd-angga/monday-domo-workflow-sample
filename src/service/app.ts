import { Hono } from 'hono';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import type { Logger } from '../lib/logger.js';
import type { Deduper, JobQueue } from './queue.js';

export const WebhookEventSchema = z.object({
  type: z.string(),
  triggerUuid: z.string(),
  boardId: z.coerce.string(),
  pulseId: z.coerce.string(),
  columnId: z.string().optional(),
  value: z.unknown().optional(),
});
export type WebhookEvent = z.infer<typeof WebhookEventSchema>;

const BodySchema = z.union([
  z.object({ challenge: z.string() }),
  z.object({ event: WebhookEventSchema }),
]);

export interface AppDeps {
  queue: JobQueue<WebhookEvent>;
  deduper: Deduper;
  logger: Logger;
  /** When set, the Authorization JWT must be signed with it (only app-created webhooks send one). */
  signingSecret?: string;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.get('/health', (c) => c.json({ ok: true }));

  app.post('/webhooks/monday', async (c) => {
    const parsed = BodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'unrecognised payload' }, 400);

    if ('challenge' in parsed.data) return c.json({ challenge: parsed.data.challenge });

    if (deps.signingSecret && !(await validJwt(c.req.header('Authorization'), deps.signingSecret))) {
      deps.logger.warn('webhook rejected: invalid or missing JWT');
      return c.json({ error: 'unauthorized' }, 401);
    }

    const event = parsed.data.event;
    if (!deps.deduper.firstTime(event.triggerUuid)) {
      deps.logger.info({ triggerUuid: event.triggerUuid }, 'duplicate webhook ignored');
      return c.json({ ok: true, duplicate: true });
    }
    deps.queue.enqueue(event);
    return c.json({ ok: true });
  });

  return app;
}

async function validJwt(header: string | undefined, secret: string): Promise<boolean> {
  if (!header) return false;
  const token = header.replace(/^Bearer\s+/i, '');
  try {
    await jwtVerify(token, new TextEncoder().encode(secret));
    return true;
  } catch {
    return false;
  }
}
