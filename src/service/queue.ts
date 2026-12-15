import type { Logger } from '../lib/logger.js';

/** Swap for a Redis/SQS-backed implementation without touching the webhook route or handlers. */
export interface JobQueue<T> {
  enqueue(job: T): void;
  /** Resolves when every queued job has been processed. */
  idle(): Promise<void>;
}

export class InMemoryQueue<T> implements JobQueue<T> {
  private readonly jobs: T[] = [];
  private running = false;
  private waiters: (() => void)[] = [];

  constructor(
    private readonly handler: (job: T) => Promise<void>,
    private readonly logger: Logger,
  ) {}

  enqueue(job: T): void {
    this.jobs.push(job);
    if (!this.running) void this.drain();
  }

  idle(): Promise<void> {
    if (!this.running && this.jobs.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private async drain(): Promise<void> {
    this.running = true;
    for (let job = this.jobs.shift(); job !== undefined; job = this.jobs.shift()) {
      try {
        await this.handler(job);
      } catch (err) {
        this.logger.error({ err }, 'job failed');
      }
    }
    this.running = false;
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }
}

/** Remembers recent trigger IDs so Monday.com retries don't run a handler twice. */
export class Deduper {
  private readonly seen = new Set<string>();

  constructor(private readonly capacity = 10_000) {}

  /** Returns true the first time an ID is seen. */
  firstTime(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > this.capacity) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }
}
