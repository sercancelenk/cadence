import { createRequire } from 'node:module';
import { Duplex, type Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
type Pace = { take: () => number };
type Budget = { hello: Pace; talk: Pace; unfinished: number };
const { gateLines, createPace, MAX_LINE_BYTES } = require('./lineGate.cjs') as {
  gateLines: (s: Duplex, o: { pace: Budget; onTooLong?: () => void; maxLineBytes?: number }) => Readable;
  createPace: (o: { perSecond: number; burst: number; now?: () => number }) => Pace;
  MAX_LINE_BYTES: number;
};
const none: Pace = { take: () => 0 };
const free: Budget = { hello: none, talk: none, unfinished: 0 };
const settle = () => new Promise((r) => setImmediate(r));

/** The app's end of a connection. `reads: false`: the agent never takes an answer. */
function connection(reads = true) {
  const written: string[] = [];
  let let1: (() => void) | null = null;
  const stream = new Duplex({
    read() {},
    write(chunk, _e, done) {
      written.push(String(chunk));
      if (reads) done();
      else let1 = done;
    },
  });
  return { stream, written, readOne: () => let1?.() };
}
function collect(out: Readable) {
  const lines: string[] = [];
  out.on('data', (l) => lines.push(String(l)));
  return lines;
}

describe('the gate for what an agent sends', () => {
  afterEach(() => vi.useRealTimers());

  it('gives whole lines, however they were cut', async () => {
    const { stream } = connection();
    const lines = collect(gateLines(stream, { pace: free }));
    for (const part of ['{"a"', ':1}\n{"b":2}\n\n{"c', '":"ş', '"}', '\n']) stream.push(part);
    await settle();
    expect(lines).toEqual(['{"a":1}\n', '{"b":2}\n', '\n', '{"c":"ş"}\n']);
    stream.push('{"half');
    stream.push(null);
    await settle();
    expect(lines).toHaveLength(4);
  });

  it('ends a connection whose line does not end, and keeps none of it', async () => {
    const { stream } = connection();
    let told = 0;
    const lines = collect(gateLines(stream, { pace: free, onTooLong: () => (told += 1) }));
    const chunk = 'x'.repeat(64 * 1024);
    for (let sent = 0; sent <= MAX_LINE_BYTES && !stream.destroyed; sent += chunk.length) {
      stream.push(chunk);
      await settle();
    }
    expect([told, stream.destroyed, lines, free.unfinished]).toEqual([1, true, [], 0]);
  });

  it('a chunk full of tiny lines stays one piece until they are due', async () => {
    const { stream } = connection();
    const pace = { hello: none, talk: createPace({ perSecond: 1, burst: 1 }), unfinished: 0 };
    collect(gateLines(stream, { pace }));
    const before = process.memoryUsage().heapUsed;
    const parts = Array.from({ length: 40 }, () => connection().stream);
    for (const s of parts) {
      gateLines(s, { pace }).on('data', () => {});
      s.push('\n'.repeat(64 * 1024));
    }
    await settle();
    // As one object for each line this would be over 200 MB.
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(40_000_000);
    for (const s of [stream, ...parts]) s.destroy();
  });

  it('a line that comes byte by byte costs more than its bytes', async () => {
    const pace = { hello: none, talk: none, unfinished: 0 };
    const all = Array.from({ length: 4 }, () => connection().stream);
    for (const s of all) gateLines(s, { pace }).on('data', () => {});
    let sent = 0;
    for (; sent < 200_000 && !all.some((s) => s.destroyed); sent += 1) {
      all[sent % 4].emit('data', Buffer.from('x'));
      if (sent % 20_000 === 0) await settle();
    }
    expect(sent).toBeLessThan(140_000);
    for (const s of all) s.destroy();
    await settle();
    expect(pace.unfinished).toBe(0);
  });

  it('what a client leaves unfinished counts for all its connections together', async () => {
    const pace = { hello: none, talk: none, unfinished: 0 };
    const all = Array.from({ length: 80 }, () => connection().stream);
    for (const s of all) {
      gateLines(s, { pace }).on('data', () => {});
      for (let i = 0; i < 8; i += 1) {
        s.push('x'.repeat(63 * 1024));
        await settle();
      }
    }
    expect(all.filter((s) => s.destroyed).length).toBeGreaterThan(10);
    expect(pace.unfinished).toBeLessThan(33 * 1024 * 1024);
    for (const s of all) s.destroy();
    await settle();
    expect(pace.unfinished).toBe(0);
  });

  it('a flood waits its turn, and nothing of it is lost', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { stream } = connection();
    const lines = collect(gateLines(stream, { pace: { hello: none, talk: createPace({ perSecond: 10, burst: 3 }), unfinished: 0 } }));
    stream.push(Array.from({ length: 25 }, (_, i) => `${i}\n`).join(''));
    await settle();
    expect(lines).toHaveLength(5);
    expect(stream.isPaused()).toBe(true);
    for (let s = 1; s <= 2; s += 1) {
      for (let i = 0; i < 10; i += 1) {
        await vi.advanceTimersByTimeAsync(101);
        await settle();
      }
      expect(lines.length).toBeGreaterThanOrEqual(5 + s * 10 - 1);
    }
    expect(lines.map(Number)).toEqual(Array.from({ length: lines.length }, (_, i) => i));
  });

  it('takes no new work while the agent does not read its answers', async () => {
    const c = connection(false);
    const lines = collect(gateLines(c.stream, { pace: free }));
    c.stream.write('x'.repeat(100_000));
    c.stream.push('1\n2\n3\n');
    await settle();
    expect(lines).toEqual([]);
    c.readOne();
    await settle();
    expect(lines).toEqual(['1\n', '2\n', '3\n']);
  });

  it('is over with its connection', async () => {
    const { stream } = connection();
    const out = gateLines(stream, { pace: { hello: { take: () => 1_000_000 }, talk: none, unfinished: 0 } });
    collect(out);
    stream.push('1\n');
    await settle();
    stream.destroy();
    await settle();
    expect(out.destroyed).toBe(true);
  });
});

describe('the budget of a client', () => {
  let time = 0;
  beforeEach(() => (time = 0));
  it('has a reserve, fills up again and never above it', () => {
    const pace = createPace({ perSecond: 100, burst: 3, now: () => time });
    expect([pace.take(), pace.take(), pace.take(), pace.take()]).toEqual([0, 0, 0, 10]);
    time += 10;
    expect([pace.take(), pace.take()]).toEqual([0, 10]);
    time += 3_600_000;
    expect([pace.take(), pace.take(), pace.take(), pace.take()]).toEqual([0, 0, 0, 10]);
  });
});
