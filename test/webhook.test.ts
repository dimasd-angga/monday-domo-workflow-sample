import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { createApp, type WebhookEvent } from '../src/service/app.js';
import { Deduper, type JobQueue } from '../src/service/queue.js';
import { silentLogger } from './helpers.js';

function setup(signingSecret?: string) {
  const jobs: WebhookEvent[] = [];
  const queue: JobQueue<WebhookEvent> = { enqueue: (j) => jobs.push(j), idle: async () => {} };
  const app = createApp({ queue, deduper: new Deduper(), logger: silentLogger, signingSecret });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request('/webhooks/monday', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  return { jobs, post };
}

const event = {
  type: 'update_column_value',
  triggerUuid: 'a1b2c3',
  boardId: 9000000001,
  pulseId: 5000000005,
  columnId: 'ecr_status',
  value: { label: { index: 19, text: 'Awaiting Approval' } },
};

describe('POST /webhooks/monday', () => {
  it('echoes the challenge', async () => {
    const res = await setup().post({ challenge: 'xyz' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challenge: 'xyz' });
  });

  it('answers 200 and queues the event for async processing', async () => {
    const { post, jobs } = setup();
    const res = await post({ event });
    expect(res.status).toBe(200);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ boardId: '9000000001', pulseId: '5000000005', columnId: 'ecr_status' });
  });

  it('drops a retried event with the same triggerUuid', async () => {
    const { post, jobs } = setup();
    await post({ event });
    const res = await post({ event });
    expect(await res.json()).toEqual({ ok: true, duplicate: true });
    expect(jobs).toHaveLength(1);
  });

  it('rejects unknown payloads', async () => {
    expect((await setup().post({ hello: 'world' })).status).toBe(400);
  });

  describe('with a signing secret', () => {
    const secret = 'test-signing-secret';
    const sign = (key: string) =>
      new SignJWT({ accountId: 1 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('5m').sign(new TextEncoder().encode(key));

    it('accepts a JWT signed with the secret', async () => {
      const { post, jobs } = setup(secret);
      const res = await post({ event }, { Authorization: await sign(secret) });
      expect(res.status).toBe(200);
      expect(jobs).toHaveLength(1);
    });

    it('rejects a missing or wrongly signed JWT', async () => {
      const { post, jobs } = setup(secret);
      expect((await post({ event })).status).toBe(401);
      expect((await post({ event }, { Authorization: await sign('other-secret') })).status).toBe(401);
      expect(jobs).toHaveLength(0);
    });

    it('still answers the challenge without a JWT', async () => {
      expect((await setup(secret).post({ challenge: 'xyz' })).status).toBe(200);
    });
  });
});
