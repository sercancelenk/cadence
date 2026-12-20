import { describe, expect, it, vi } from 'vitest';
import { createPersistQueue } from './persistQueue';

describe('createPersistQueue', () => {
  it('runs writes strictly in enqueue order', async () => {
    const order: number[] = [];
    const queue = createPersistQueue(async (n: number) => {
      order.push(n);
      return { ok: true as const };
    });
    await queue.enqueue(1);
    await queue.enqueue(2);
    await queue.enqueue(3);
    expect(order).toEqual([1, 2, 3]);
  });

  it('discards stale failure when a newer job superseded it', async () => {
    let resolveFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((r) => {
      resolveFirst = r;
    });
    const write = vi.fn(async (n: number) => {
      if (n === 1) {
        await firstGate;
        return { ok: false as const, reason: 'io', error: 'disk full' };
      }
      return { ok: true as const };
    });
    const queue = createPersistQueue(write);
    const p1 = queue.enqueue(1);
    const p2 = queue.enqueue(2);
    resolveFirst?.();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ ok: true });
    expect(r2).toEqual({ ok: true });
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('surfaces failure from the latest job', async () => {
    const queue = createPersistQueue(async () => ({ ok: false as const, reason: 'rejected', error: 'nope' }));
    const r = await queue.enqueue({ x: 1 });
    expect(r).toEqual({ ok: false, reason: 'rejected', error: 'nope' });
  });

  it('flush waits until the tail promise settles', async () => {
    let done = false;
    const queue = createPersistQueue(async () => {
      await new Promise((r) => setTimeout(r, 30));
      done = true;
      return { ok: true as const };
    });
    void queue.enqueue(1);
    await queue.flush();
    expect(done).toBe(true);
  });

  it('keeps the queue alive when a write throws', async () => {
    const queue = createPersistQueue(async (n: number) => {
      if (n === 1) throw new Error('disk exploded');
      return { ok: true as const };
    });
    await expect(queue.enqueue(1)).rejects.toThrow('disk exploded');
    await expect(queue.enqueue(2)).resolves.toEqual({ ok: true });
    await queue.flush();
  });

  it('tracks latestSeq across enqueues', async () => {
    const queue = createPersistQueue(async () => ({ ok: true }));
    expect(queue.latestSeq()).toBe(0);
    void queue.enqueue(1);
    expect(queue.latestSeq()).toBe(1);
    await queue.enqueue(2);
    expect(queue.latestSeq()).toBe(2);
  });

  it('cancelPending drops stale in-flight failure results', async () => {
    let resolveFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((r) => {
      resolveFirst = r;
    });
    const write = vi.fn(async (n: number) => {
      if (n === 1) {
        await firstGate;
        return { ok: false as const, reason: 'write-conflict', writeGeneration: 5 };
      }
      return { ok: true as const };
    });
    const queue = createPersistQueue(write);
    const p1 = queue.enqueue(1);
    queue.cancelPending();
    resolveFirst?.();
    await expect(p1).resolves.toMatchObject({ ok: true });
  });

  it('cancelPending stops a queued job that has not started from writing, and leaves later jobs alone', async () => {
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const written: number[] = [];
    const write = vi.fn(async (n: number) => {
      written.push(n);
      if (n === 1) await firstGate;
      return { ok: true as const };
    });
    const queue = createPersistQueue(write);
    const p1 = queue.enqueue(1);
    await Promise.resolve();
    const p2 = queue.enqueue(2); // queued behind the in-flight 1
    queue.cancelPending();
    const p3 = queue.enqueue(3); // a write made after the cancel is a normal write
    releaseFirst?.();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(written).toEqual([1, 3]);
    // A job that never wrote says so, so nobody records its payload as saved.
    expect(r2).toEqual({ ok: true, cancelled: true });
    expect(r1).not.toHaveProperty('cancelled');
    expect(r3).not.toHaveProperty('cancelled');
  });

  it('passes writeGeneration on failed writes', async () => {
    const queue = createPersistQueue(async () => ({
      ok: false as const,
      reason: 'write-conflict',
      writeGeneration: 12,
    }));
    await expect(queue.enqueue({})).resolves.toEqual({
      ok: false,
      reason: 'write-conflict',
      writeGeneration: 12,
    });
  });

  it('idle() is false from enqueue until the job finished, even when the write fails', async () => {
    let release!: () => void;
    const q = createPersistQueue(async (fail: boolean) => {
      await new Promise<void>((r) => {
        release = r;
      });
      if (fail) throw new Error('boom');
      return { ok: true as const };
    });
    expect(q.idle()).toBe(true);
    const p = q.enqueue(true);
    expect(q.idle()).toBe(false);
    await Promise.resolve();
    release();
    await expect(p).rejects.toThrow('boom');
    expect(q.idle()).toBe(true);
  });
});
