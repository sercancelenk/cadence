/**
 * Serializes async persist calls so a slower write cannot overwrite a newer
 * in-memory snapshot on disk (out-of-order IPC completion).
 */

/** `cancelled`: the job was dropped by `cancelPending` before it started, so its payload never reached `write`. */
export type PersistOk = { ok: true; cancelled?: true };
export type PersistFail = { ok: false; reason: string; error?: string; writeGeneration?: number };
export type PersistResult = PersistOk | PersistFail;

export type PersistQueue<T> = {
  enqueue: (payload: T) => Promise<PersistResult>;
  flush: () => Promise<void>;
  /**
   * Drop what is queued: jobs enqueued before this call that have not started never call `write`, and the
   * results of jobs already in flight are dropped (IPC already sent cannot be recalled).
   */
  cancelPending: () => void;
  /** Latest sequence number accepted (for tests/diagnostics). */
  latestSeq: () => number;
  /** No job is queued or running. */
  idle: () => boolean;
};

export function createPersistQueue<T>(
  write: (payload: T) => Promise<PersistResult>,
): PersistQueue<T> {
  let tail: Promise<void> = Promise.resolve();
  let seq = 0;
  let latestSeq = 0;
  /** Jobs with a sequence number up to this were cancelled; one that has not started must not write. */
  let cancelledUpTo = 0;
  /** Jobs enqueued whose run has not finished yet. */
  let open = 0;

  return {
    latestSeq: () => latestSeq,

    idle: () => open === 0,

    enqueue(payload: T): Promise<PersistResult> {
      const jobSeq = ++seq;
      latestSeq = jobSeq;

      const run = async (): Promise<PersistResult> => {
        if (jobSeq <= cancelledUpTo) return { ok: true, cancelled: true };
        const result = await write(payload);
        if (jobSeq < latestSeq) {
          return { ok: true };
        }
        return result;
      };

      open += 1;
      const p = tail.then(run, run).finally(() => {
        open -= 1;
      });
      tail = p.then(
        () => undefined,
        () => undefined,
      );
      return p;
    },

    async flush(): Promise<void> {
      await tail;
    },

    cancelPending(): void {
      cancelledUpTo = seq;
      latestSeq = ++seq;
    },
  };
}
