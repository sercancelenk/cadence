import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  flushPendingSaveGlobal,
  registerBeforeFlushHook,
  registerFlushPendingSave,
  runBeforeFlushHooks,
  unregisterFlushPendingSave,
} from './pendingSaveFlush';

describe('pendingSaveFlush', () => {
  afterEach(() => {
    unregisterFlushPendingSave();
  });

  it('runs registered before-flush hooks in order', async () => {
    const order: number[] = [];
    const disposeA = registerBeforeFlushHook(async () => {
      order.push(1);
    });
    registerBeforeFlushHook(() => {
      order.push(2);
    });
    await runBeforeFlushHooks();
    expect(order).toEqual([1, 2]);
    disposeA();
    await runBeforeFlushHooks();
    expect(order).toEqual([1, 2, 2]);
  });

  it('awaits the global flush after hooks', async () => {
    const flush = vi.fn().mockResolvedValue(undefined);
    registerFlushPendingSave(flush);
    const hook = vi.fn();
    registerBeforeFlushHook(hook);
    await flushPendingSaveGlobal();
    expect(hook).toHaveBeenCalledTimes(1);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('no-ops when no global flush is registered', async () => {
    unregisterFlushPendingSave();
    await expect(flushPendingSaveGlobal()).resolves.toBeUndefined();
  });

  it("runs 'editor' phase hooks before 'default' phase hooks", async () => {
    const order: string[] = [];
    // Register default first, editor second — phase must win over insertion.
    const disposeDefault = registerBeforeFlushHook(() => {
      order.push('default');
    });
    const disposeEditor = registerBeforeFlushHook(() => {
      order.push('editor');
    }, 'editor');
    await runBeforeFlushHooks();
    disposeDefault();
    disposeEditor();
    expect(order).toEqual(['editor', 'default']);
  });

  it("awaits an async 'editor' hook before running 'default' hooks", async () => {
    const order: string[] = [];
    const disposeEditor = registerBeforeFlushHook(async () => {
      await Promise.resolve();
      order.push('editor');
    }, 'editor');
    const disposeDefault = registerBeforeFlushHook(() => {
      order.push('default');
    });
    await runBeforeFlushHooks();
    disposeEditor();
    disposeDefault();
    expect(order).toEqual(['editor', 'default']);
  });
});

describe('sign-out support (T028 D1, D2)', () => {
  it('an editor-phase hook that throws counts as unsaved too, and the hooks after it still run (review D1b)', async () => {
    const { registerBeforeFlushHook: register, runBeforeFlushHooksReporting } = await import('./pendingSaveFlush');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ran: string[] = [];
    const offs = [
      register(() => {
        ran.push('editor-throws');
        throw new Error('editor boom');
      }, 'editor'),
      register(() => {
        ran.push('default-ok');
      }),
    ];
    try {
      expect((await runBeforeFlushHooksReporting()).unsaved).toBe(1);
      expect(ran).toEqual(['editor-throws', 'default-ok']);
      expect(errors).toHaveBeenCalledWith('[cadence] before-flush (editor) hook failed', expect.any(Error));
    } finally {
      offs.forEach((off) => off());
      errors.mockRestore();
    }
  });

  it('runBeforeFlushHooksReporting counts hooks that report an unsaved draft or throw; runBeforeFlushHooks still never throws', async () => {
    const { DRAFT_UNSAVED, registerBeforeFlushHook: register, runBeforeFlushHooks: run, runBeforeFlushHooksReporting } =
      await import('./pendingSaveFlush');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ran: string[] = [];
    const offs = [
      register(() => {
        ran.push('ok');
      }, 'editor'),
      register(() => {
        ran.push('unsaved');
        return DRAFT_UNSAVED;
      }),
      register(async () => {
        ran.push('throws');
        throw new Error('boom');
      }),
      register(() => {
        ran.push('after');
      }),
    ];
    try {
      expect((await runBeforeFlushHooksReporting()).unsaved).toBe(2);
      expect(ran).toEqual(['ok', 'unsaved', 'throws', 'after']);
      await expect(run()).resolves.toBeUndefined();
      expect(errors).toHaveBeenCalled();
    } finally {
      offs.forEach((off) => off());
      errors.mockRestore();
    }
  });

  it('user operations: counted from begin to end (end is idempotent, runs on a throw), idle waiters wake at zero', async () => {
    const { beginUserOperation, trackUserOperation, userOperationsInFlight, whenUserOperationsIdle } = await import(
      './pendingSaveFlush'
    );
    expect(userOperationsInFlight()).toBe(0);
    await expect(whenUserOperationsIdle()).resolves.toBeUndefined();
    const end = beginUserOperation();
    let finish!: () => void;
    const tracked = trackUserOperation(
      () =>
        new Promise<void>((_, reject) => {
          finish = () => reject(new Error('failed'));
        }),
    );
    expect(userOperationsInFlight()).toBe(2);
    let idle = false;
    void whenUserOperationsIdle().then(() => {
      idle = true;
    });
    end();
    end();
    expect(userOperationsInFlight()).toBe(1);
    finish();
    await expect(tracked).rejects.toThrow('failed');
    await Promise.resolve();
    expect(userOperationsInFlight()).toBe(0);
    expect(idle).toBe(true);
  });
});
