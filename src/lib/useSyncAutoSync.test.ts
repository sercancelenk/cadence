/**
 * Tests for `runSyncCycle` — the core auto-sync algorithm extracted
 * from `useSyncAutoSync`. We exercise it against a fully scripted
 * `FakeBackend` that records every interaction, so every branch
 * (first-time pull, first-time seed, dirty push, clean pull, not-
 * modified, conflict, error, corrupt remote) is asserted explicitly.
 *
 * The hook itself is a thin wrapper that forwards into this function,
 * so testing this is testing the hook's correctness without touching
 * a React renderer.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../model';
import { runSyncCycle } from './useSyncAutoSync';
import { subscribeSyncEvents, type SyncEvent } from './syncEvents';
import type {
  SyncBackend,
  SyncPullOutcome,
  SyncPushOutcome,
  SyncRecord,
} from './syncBackends/types';

function makeData(label: string): AppData {
  // `version: 3` (= DATA_VERSION) keeps normalizeData on the modern
  // path and prevents the v1→v2 migration from rewriting team IDs.
  // Different `label`s produce different fingerprints under
  // computeLocalEtag, which is what the dirty-check tests need.
  return {
    version: 3,
    teams: [{ id: label, name: label, createdAt: '2026-05-19T00:00:00.000Z', status: 'active' }],
    people: [],
    items: [],
    notes: [],
    todoItems: [],
    todoGroups: [],
    notifiedReminderIds: [],
  } as unknown as AppData;
}

type Scripted = {
  pull?: SyncPullOutcome | ((priorEtag?: string) => SyncPullOutcome | Promise<SyncPullOutcome>);
  push?: SyncPushOutcome | ((data: AppData, ifMatchEtag?: string) => SyncPushOutcome | Promise<SyncPushOutcome>);
};

function makeFakeBackend(initialRecord: SyncRecord | null, script: Scripted) {
  const calls: { method: 'pull' | 'push'; etag?: string }[] = [];
  let record = initialRecord;
  const backend: SyncBackend = {
    id: 'gdrive',
    displayName: 'Fake Drive',
    e2eEncryption: true,
    async status() {
      return 'ready';
    },
    async pull(priorEtag) {
      calls.push({ method: 'pull', etag: priorEtag });
      if (!script.pull) throw new Error('pull not scripted');
      if (typeof script.pull === 'function') return script.pull(priorEtag);
      return script.pull;
    },
    async push(data: AppData, ifMatchEtag?: string) {
      calls.push({ method: 'push', etag: ifMatchEtag });
      if (!script.push) throw new Error('push not scripted');
      if (typeof script.push === 'function') return script.push(data, ifMatchEtag);
      return script.push;
    },
    getRecord() {
      return record;
    },
    setRecord(next) {
      record = next;
    },
    describe() {
      return 'fake';
    },
  };
  return {
    backend,
    calls,
    get record() {
      return record;
    },
  };
}

function captureEvents(): { events: SyncEvent[]; unsubscribe: () => void } {
  const events: SyncEvent[] = [];
  const unsubscribe = subscribeSyncEvents((e) => events.push(e));
  return { events, unsubscribe };
}

describe('runSyncCycle (first-time / no record)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('pulls a baseline when the remote has an existing snapshot', async () => {
    const fake = makeFakeBackend(null, {
      pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-1' },
    });
    const { events, unsubscribe } = captureEvents();
    const applied: AppData[] = [];

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('baseline-pulled');
    expect(applied).toHaveLength(1);
    expect((applied[0].teams as unknown as { id: string }[])[0].id).toBe('remote');
    expect(fake.record?.etag).toBe('rev-1');
    expect(fake.record?.localFingerprint).toBeTruthy();
    expect(fake.record?.lastSyncedAt).toBeTruthy();
    expect(fake.calls).toEqual([{ method: 'pull', etag: undefined }]);
    expect(events.some((e) => e.kind === 'success')).toBe(true);
    unsubscribe();
  });

  it('never seeds over a corrupt remote snapshot', async () => {
    // A damaged-but-real Cadence snapshot must NOT be overwritten by our seed.
    const fake = makeFakeBackend(null, { pull: { kind: 'corrupt' } });
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });

    expect(action).toBe('corrupt-remote');
    expect(fake.calls.some((c) => c.method === 'push')).toBe(false);
    expect(fake.record).toBeNull();
    expect(events.some((e) => e.kind === 'error' && e.code === 'corrupt')).toBe(true);
    unsubscribe();
  });

  it('seeds the remote when it has no snapshot yet', async () => {
    const fake = makeFakeBackend(null, {
      pull: { kind: 'no-snapshot' },
      push: { kind: 'ok', etag: 'rev-1' },
    });
    const { events, unsubscribe } = captureEvents();
    const applied: AppData[] = [];

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('baseline-seeded');
    expect(applied).toHaveLength(0); // we pushed, didn't apply remote
    expect(fake.record?.etag).toBe('rev-1');
    expect(fake.record?.localFingerprint).toBeTruthy();
    expect(fake.calls.map((c) => c.method)).toEqual(['pull', 'push']);
    expect(events.some((e) => e.kind === 'success')).toBe(true);
    unsubscribe();
  });

  it('reports an error if the first pull errors with http-error', async () => {
    const fake = makeFakeBackend(null, {
      pull: { kind: 'http-error', status: 500, message: 'oops' },
    });
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });

    expect(action).toBe('pull-error');
    expect(fake.record).toBeNull();
    expect(events.some((e) => e.kind === 'error')).toBe(true);
    unsubscribe();
  });

  it('refuses to overwrite local when the remote snapshot has corrupt shape', async () => {
    const fake = makeFakeBackend(null, {
      pull: { kind: 'ok', data: { not: 'valid' } as unknown as AppData, etag: 'rev-1' },
    });
    const { events, unsubscribe } = captureEvents();
    const applied: AppData[] = [];

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('corrupt-remote');
    expect(applied).toHaveLength(0);
    expect(fake.record).toBeNull();
    expect(events.find((e) => e.kind === 'error')?.code).toBe('corrupt');
    unsubscribe();
  });
});

describe('runSyncCycle (steady state — record exists)', () => {
  it('pushes when local data has changed since last sync (dirty)', async () => {
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: '"old-fingerprint"', lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { push: { kind: 'ok', etag: 'rev-2' } },
    );
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });

    expect(action).toBe('pushed');
    expect(fake.calls).toEqual([{ method: 'push', etag: 'rev-1' }]);
    expect(fake.record?.etag).toBe('rev-2');
    expect(fake.record?.localFingerprint).not.toBe('"old-fingerprint"');
    expect(events.some((e) => e.kind === 'error')).toBe(false);
    unsubscribe();
  });

  it('never pushes a locked note\'s plaintext signature to the remote (T006)', async () => {
    const SECRET = 'T006-SYNC-SECRET-MARK';
    const pushed: unknown[] = [];
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: '"old-fingerprint"', lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { push: (data) => { pushed.push(data); return { kind: 'ok', etag: 'rev-2' }; } },
    );
    const local = {
      ...makeData('local'),
      notes: [{ id: 'n1', title: 'L', body: '', locked: true, cipher: { ivB64: 'iv', cipherB64: 'ct' }, lockedBodySignature: SECRET }],
    } as unknown as AppData;

    const action = await runSyncCycle({ backend: fake.backend, localData: local, applyRemote: () => true });

    expect(action).toBe('pushed');
    expect(JSON.stringify(pushed)).not.toContain(SECRET);
    expect((pushed[0] as AppData).notes[0]).toMatchObject({ id: 'n1', locked: true, cipher: { ivB64: 'iv', cipherB64: 'ct' } });
    expect(local.notes[0]!.lockedBodySignature).toBe(SECRET);
  });

  it('does a conditional pull when local is clean', async () => {
    // We need a fingerprint that matches the local data so the cycle
    // sees "clean". The easiest way to get one is to compute it from
    // the same `localData` we will pass in.
    const local = makeData('local');
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'not-modified' } },
    );

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      applyRemote: () => true,
    });

    expect(action).toBe('not-modified');
    expect(fake.calls).toEqual([{ method: 'pull', etag: 'rev-1' }]);
    expect(fake.record?.localFingerprint).toBe(fp); // unchanged
  });

  it('applies remote when conditional pull returns new data', async () => {
    const local = makeData('local');
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-2' } },
    );
    const applied: AppData[] = [];

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('pulled');
    expect(applied).toHaveLength(1);
    expect(fake.record?.etag).toBe('rev-2');
  });

  it('publishes a conflict error when push hits 412 / conflict', async () => {
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: '"old-fingerprint"', lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { push: { kind: 'conflict', currentEtag: 'rev-9' } },
    );
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });

    expect(action).toBe('push-error');
    // Record is NOT updated on conflict — the user resolves explicitly.
    expect(fake.record?.etag).toBe('rev-1');
    expect(events.find((e) => e.kind === 'error')?.code).toBe('conflict');
    unsubscribe();
  });

  it('publishes auth-required when push reports auth-required', async () => {
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: '"old-fingerprint"', lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { push: { kind: 'auth-required' } },
    );
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });

    expect(action).toBe('push-error');
    expect(events.find((e) => e.kind === 'error')?.code).toBe('auth-required');
    unsubscribe();
  });

  it('refuses to apply corrupt remote on a conditional pull', async () => {
    const local = makeData('local');
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'ok', data: 42 as unknown as AppData, etag: 'rev-2' } },
    );
    const applied: AppData[] = [];

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('corrupt-remote');
    expect(applied).toHaveLength(0);
    expect(fake.record?.etag).toBe('rev-1'); // unchanged
  });

  it('flushes editor buffers before pushing so a pending edit is not stranded', async () => {
    // record matches `local`, but an uncommitted editor buffer (revealed by
    // flushLocal) means there ARE local changes. flush-before-push must surface
    // them as a normal dirty push instead of treating local as clean.
    const local = makeData('local');
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    let current = local;
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { push: { kind: 'ok', etag: 'rev-2' } },
    );

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      getLocalData: () => current,
      flushLocal: async () => {
        current = makeData('local-edited');
      },
      applyRemote: () => true,
    });

    expect(action).toBe('pushed');
    expect(fake.record?.etag).toBe('rev-2');
    expect(fake.calls.some((c) => c.method === 'push')).toBe(true);
  });

  it('skips pull when local fingerprint changes DURING the network pull', async () => {
    const local = makeData('local');
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    let current = local;
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      {
        // The pull itself is the window during which the user edits locally.
        pull: () => {
          current = makeData('local-edited');
          return { kind: 'ok', data: makeData('remote'), etag: 'rev-2' };
        },
      },
    );
    const applied: AppData[] = [];
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      getLocalData: () => current,
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('local-changed-during-pull');
    expect(applied).toHaveLength(0);
    expect(fake.record?.etag).toBe('rev-1');
    expect(events.some((e) => e.code === 'local-edits')).toBe(true);
    unsubscribe();
  });
});

describe('runSyncCycle (additional branches)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports push-error when baseline seed push fails', async () => {
    const fake = makeFakeBackend(null, {
      pull: { kind: 'no-snapshot' },
      push: { kind: 'http-error', status: 500, message: 'fail' },
    });
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });

    expect(action).toBe('push-error');
    expect(fake.record).toBeNull();
    expect(events.some((e) => e.kind === 'error')).toBe(true);
    unsubscribe();
  });

  it('reports pull-error on steady-state conditional pull failure', async () => {
    const local = makeData('local');
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'network-error', message: 'offline' } },
    );
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      applyRemote: () => true,
    });

    expect(action).toBe('pull-error');
    expect(events.some((e) => e.kind === 'error')).toBe(true);
    unsubscribe();
  });

  it('skips baseline apply when local edits appear during first pull', async () => {
    const fake = makeFakeBackend(null, {
      pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-1' },
    });
    let current = makeData('local');
    const applied: AppData[] = [];

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: current,
      getLocalData: () => current,
      flushLocal: async () => {
        current = makeData('local-edited');
      },
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('local-changed-during-pull');
    expect(applied).toHaveLength(0);
    expect(fake.record).toBeNull();
  });

  it('skips applying remote when local is edited during the network pull itself', async () => {
    // Regression: previously the apply guard only compared local state
    // before/after the flush step, so edits made while a slow pull was
    // in flight were silently overwritten. The guard now also compares
    // against the fingerprint captured BEFORE the pull started.
    const local = makeData('local');
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    let current = local;
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      {
        pull: async () => {
          // User edits while the pull request is in flight.
          current = makeData('local-edited-during-pull');
          return { kind: 'ok', data: makeData('remote'), etag: 'rev-2' };
        },
      },
    );
    const applied: AppData[] = [];
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      getLocalData: () => current,
      flushLocal: async () => {},
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('local-changed-during-pull');
    expect(applied).toHaveLength(0);
    expect(fake.record?.etag).toBe('rev-1');
    expect(events.some((e) => e.code === 'local-edits')).toBe(true);
    unsubscribe();
  });

  it('refuses to apply a structurally-valid but empty remote over a populated local workspace', async () => {
    // `parseRemoteSnapshot` only checks shape, so an all-empty payload
    // (e.g. pushed by a buggy/old peer) passes it. Applying it would wipe
    // the user's data — the guard must skip and surface an error instead.
    const local = {
      ...makeData('local'),
      notes: [
        { id: 'n1', title: 'Keep me', body: 'important', locked: false, createdAt: '2026-05-19T00:00:00.000Z', updatedAt: '2026-05-19T00:00:00.000Z' },
      ],
    } as unknown as AppData;
    const { computeLocalEtag } = await import('./syncFingerprint');
    const fp = await computeLocalEtag(local);
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-2' } }, // makeData = empty workspace
    );
    const applied: AppData[] = [];
    const { events, unsubscribe } = captureEvents();

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: local,
      getLocalData: () => local,
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });

    expect(action).toBe('empty-remote-skipped');
    expect(applied).toHaveLength(0);
    expect(fake.record?.etag).toBe('rev-1'); // record untouched → retried later
    expect(events.some((e) => e.code === 'empty-remote')).toBe(true);
    unsubscribe();
  });

  describe('remote written by a build that does not know notes', () => {
    const NOTE = (id: string) => ({
      id,
      title: id,
      body: 'important',
      locked: false,
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
    });
    const localWithNotes = () =>
      ({ ...makeData('local'), notes: [NOTE('n1'), NOTE('n2')] }) as unknown as AppData;

    async function cycle(remote: unknown, local: AppData) {
      const { computeLocalEtag } = await import('./syncFingerprint');
      const fp = await computeLocalEtag(local);
      const fake = makeFakeBackend(
        { etag: 'rev-1', localFingerprint: fp, lastSyncedAt: '2026-05-19T00:00:00.000Z' },
        { pull: { kind: 'ok', data: remote as AppData, etag: 'rev-2' } },
      );
      const applied: AppData[] = [];
      const { events, unsubscribe } = captureEvents();
      const action = await runSyncCycle({
        backend: fake.backend,
        localData: local,
        getLocalData: () => local,
        applyRemote: (d) => {
          applied.push(d);
          return true;
        },
      });
      unsubscribe();
      return { action, applied, events, fake };
    }

    it('refuses to replace local notes with a snapshot that has no notes collection at all', async () => {
      const { notes: _omitted, ...oldPeer } = makeData('remote') as unknown as Record<string, unknown>;
      const { action, applied, events, fake } = await cycle(oldPeer, localWithNotes());

      expect(action).toBe('remote-without-notes-skipped');
      expect(applied).toHaveLength(0);
      expect(fake.record?.etag).toBe('rev-1');
      expect(events.some((e) => e.code === 'remote-without-notes')).toBe(true);
    });

    it('still applies a snapshot that has a notes collection, even when it holds fewer notes', async () => {
      // A newer build always writes `notes`; fewer notes there is a real deletion.
      const remote = { ...makeData('remote'), notes: [NOTE('n1')] };
      const { action, applied } = await cycle(remote, localWithNotes());

      expect(action).toBe('pulled');
      expect(applied).toHaveLength(1);
      expect(applied[0]!.notes.map((n) => n.id)).toEqual(['n1']);
    });

    it('does not block when this device has no notes to protect', async () => {
      const { notes: _omitted, ...oldPeer } = makeData('remote') as unknown as Record<string, unknown>;
      const { action, applied } = await cycle(oldPeer, makeData('local'));

      expect(action).toBe('pulled');
      expect(applied).toHaveLength(1);
    });
  });

  it('warns once per session that gdrive sync omits images when attachments exist', async () => {
    const { __resetCloudAttachmentNotice } = await import('./useSyncAutoSync');
    __resetCloudAttachmentNotice();

    const local = {
      ...makeData('local'),
      notes: [
        {
          id: 'n1',
          title: 'has image',
          body: '',
          locked: true,
          cipher: { ivB64: 'a', cipherB64: 'b' },
          attachmentRefs: ['att-12345678'],
          createdAt: '2026-05-19T00:00:00.000Z',
          updatedAt: '2026-05-19T00:00:00.000Z',
        },
      ],
    } as unknown as AppData;

    // Always-dirty drive backend: getRecord returns a stale fingerprint and
    // setRecord is a no-op, so every cycle pushes (a "successful" action).
    const driveBackend: SyncBackend = {
      id: 'gdrive',
      displayName: 'Drive',
      e2eEncryption: true,
      status: async () => 'ready',
      pull: async () => ({ kind: 'not-modified' }),
      push: async () => ({ kind: 'ok', etag: 'rev-x' }),
      getRecord: () => ({ etag: 'rev-1', localFingerprint: '"always-stale"', lastSyncedAt: '2026-05-19T00:00:00.000Z' }),
      setRecord: () => {},
      describe: () => 'drive',
    };

    const { events, unsubscribe } = captureEvents();
    const a1 = await runSyncCycle({ backend: driveBackend, localData: local, applyRemote: () => true, userId: 'u1' });
    const a2 = await runSyncCycle({ backend: driveBackend, localData: local, applyRemote: () => true, userId: 'u1' });

    expect(a1).toBe('pushed');
    expect(a2).toBe('pushed');
    expect(events.filter((e) => e.code === 'attachments-not-synced')).toHaveLength(1);
    unsubscribe();
  });

  it('does not warn about gdrive image sync when there are no attachments', async () => {
    const { __resetCloudAttachmentNotice } = await import('./useSyncAutoSync');
    __resetCloudAttachmentNotice();

    const driveBackend: SyncBackend = {
      id: 'gdrive',
      displayName: 'Drive',
      e2eEncryption: true,
      status: async () => 'ready',
      pull: async () => ({ kind: 'not-modified' }),
      push: async () => ({ kind: 'ok', etag: 'rev-x' }),
      getRecord: () => ({ etag: 'rev-1', localFingerprint: '"always-stale"', lastSyncedAt: '2026-05-19T00:00:00.000Z' }),
      setRecord: () => {},
      describe: () => 'drive',
    };

    const { events, unsubscribe } = captureEvents();
    await runSyncCycle({ backend: driveBackend, localData: makeData('local'), applyRemote: () => true, userId: 'u1' });
    expect(events.some((e) => e.code === 'attachments-not-synced')).toBe(false);
    unsubscribe();
  });

  it('continues when computeLocalEtag throws (safe fingerprint fallback)', async () => {
    vi.spyOn(await import('./syncFingerprint'), 'computeLocalEtag').mockRejectedValue(new Error('no crypto'));
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: 'fp-old', lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'not-modified' } },
    );

    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });

    expect(action).toBe('not-modified');
    vi.restoreAllMocks();
  });

  it('treats empty localFingerprint as baseline (first-time sync)', async () => {
    const fake = makeFakeBackend(
      { etag: 'rev-0', localFingerprint: '', lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'no-snapshot' }, push: { kind: 'ok', etag: 'rev-1' } },
    );
    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });
    expect(action).toBe('baseline-seeded');
    expect(fake.calls.map((c) => c.method)).toEqual(['pull', 'push']);
  });

  it('skips dirty push when fingerprint is empty and does conditional pull', async () => {
    vi.spyOn(await import('./syncFingerprint'), 'computeLocalEtag').mockResolvedValue('');
    const fake = makeFakeBackend(
      { etag: 'rev-1', localFingerprint: 'fp-old', lastSyncedAt: '2026-05-19T00:00:00.000Z' },
      { pull: { kind: 'not-modified' } },
    );
    const action = await runSyncCycle({
      backend: fake.backend,
      localData: makeData('local'),
      applyRemote: () => true,
    });
    expect(action).toBe('not-modified');
    expect(fake.calls).toEqual([{ method: 'pull', etag: 'rev-1' }]);
    vi.restoreAllMocks();
  });

});

describe('runSyncCycle (a block that appears after the flush)', () => {
  const recordFor = async (local: AppData) => {
    const { computeLocalEtag } = await import('./syncFingerprint');
    return {
      etag: 'rev-1',
      localFingerprint: await computeLocalEtag(local),
      lastSyncedAt: '2026-05-19T00:00:00.000Z',
    };
  };

  it('does not apply the remote copy when writes become blocked after the flush', async () => {
    const local = makeData('local');
    const fake = makeFakeBackend(await recordFor(local), {
      pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-2' },
    });
    const applied: AppData[] = [];
    let blocked = false;

    await expect(
      runSyncCycle({
        backend: fake.backend,
        localData: local,
        flushLocal: async () => {
          blocked = true;
        },
        isBlocked: () => blocked,
        applyRemote: (d) => {
          applied.push(d);
          return true;
        },
      }),
    ).rejects.toThrow(/not being saved/);

    expect(applied).toHaveLength(0);
  });

  it('does not push when writes become blocked after the flush', async () => {
    const local = makeData('local');
    let current = local;
    let blocked = false;
    const fake = makeFakeBackend(await recordFor(local), { push: { kind: 'ok', etag: 'rev-2' } });

    await expect(
      runSyncCycle({
        backend: fake.backend,
        localData: local,
        getLocalData: () => current,
        flushLocal: async () => {
          current = makeData('local-edited');
          blocked = true;
        },
        isBlocked: () => blocked,
        applyRemote: () => true,
      }),
    ).rejects.toThrow(/not being saved/);

    expect(fake.calls.some((c) => c.method === 'push')).toBe(false);
  });

  it('does not seed the remote when writes become blocked after the flush', async () => {
    let blocked = false;
    const fake = makeFakeBackend(null, { pull: { kind: 'no-snapshot' }, push: { kind: 'ok', etag: 'rev-1' } });

    await expect(
      runSyncCycle({
        backend: fake.backend,
        localData: makeData('local'),
        flushLocal: async () => {
          blocked = true;
        },
        isBlocked: () => blocked,
        applyRemote: () => true,
      }),
    ).rejects.toThrow(/not being saved/);

    expect(fake.calls.some((c) => c.method === 'push')).toBe(false);
  });

  it('still applies and pushes when nothing is blocked', async () => {
    const local = makeData('local');
    const fake = makeFakeBackend(await recordFor(local), {
      pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-2' },
    });
    const applied: AppData[] = [];
    await runSyncCycle({
      backend: fake.backend,
      localData: local,
      isBlocked: () => false,
      applyRemote: (d) => {
        applied.push(d);
        return true;
      },
    });
    expect(applied).toHaveLength(1);
  });
});

describe('runSyncCycle (a remote copy that was not applied, T028 D4)', () => {
  const recordFor = async (local: AppData) => {
    const { computeLocalEtag } = await import('./syncFingerprint');
    return {
      etag: 'rev-1',
      localFingerprint: await computeLocalEtag(local),
      lastSyncedAt: '2026-05-19T00:00:00.000Z',
    };
  };
  it('a refused apply keeps the record, and the next cycle does not push the unchanged local copy over the remote', async () => {
    const local = makeData('local');
    let remote = makeData('other-device-edit');
    const fake = makeFakeBackend(await recordFor(local), {
      pull: (priorEtag) =>
        priorEtag === 'rev-2' ? { kind: 'not-modified' } : { kind: 'ok', data: remote, etag: 'rev-2' },
      push: (data) => {
        remote = data;
        return { kind: 'ok', etag: 'rev-3' };
      },
    });
    const recordBefore = fake.record;
    let accept = false;
    const applied: AppData[] = [];
    const applyRemote = (d: AppData) => {
      if (!accept) return false;
      applied.push(d);
      return true;
    };

    // Sealed for a sign-out: the apply is refused and the local flush resolves quietly.
    const first = await runSyncCycle({ backend: fake.backend, localData: local, flushLocal: async () => {}, applyRemote });
    expect(first).toBe('apply-skipped');
    expect(fake.record).toBe(recordBefore);

    // Next session: the same local copy, the workspace accepts again.
    accept = true;
    const second = await runSyncCycle({ backend: fake.backend, localData: local, flushLocal: async () => {}, applyRemote });
    expect(second).toBe('pulled');
    expect(fake.calls.some((c) => c.method === 'push')).toBe(false);
    expect(remote.teams[0]?.id).toBe('other-device-edit');
    expect(applied).toHaveLength(1);
  });

  it('a refused first-time (baseline) apply sets no record', async () => {
    const fake = makeFakeBackend(null, { pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-1' } });
    const action = await runSyncCycle({ backend: fake.backend, localData: makeData('local'), applyRemote: () => false });
    expect(action).toBe('apply-skipped');
    expect(fake.record).toBeNull();
  });

  it('the record is set only after the applied copy is confirmed on disk; a failed confirm keeps the record', async () => {
    const local = makeData('local');
    const fake = makeFakeBackend(await recordFor(local), {
      pull: { kind: 'ok', data: makeData('remote'), etag: 'rev-2' },
    });
    const recordBefore = fake.record;
    let applied = false;
    let flushes = 0;
    await expect(
      runSyncCycle({
        backend: fake.backend,
        localData: local,
        getLocalData: () => (applied ? makeData('remote') : local),
        flushLocal: async () => {
          flushes += 1;
          if (applied) throw new Error('write failed');
        },
        applyRemote: () => {
          applied = true;
          return true;
        },
      }),
    ).rejects.toThrow('write failed');
    expect(flushes).toBe(3);
    expect(fake.record).toBe(recordBefore);
  });
});

describe('runSyncCycle and the agent access stamp of this device', () => {
  const stamped = (label: string, stamp: string) => ({ ...makeData(label), agentAccessStamp: stamp }) as AppData;

  it('is no edit: a newer remote copy is still pulled, and this device keeps its own stamp', async () => {
    let record: SyncRecord | null = null;
    const seeded = makeFakeBackend(null, { pull: { kind: 'no-snapshot' }, push: { kind: 'ok', etag: 'rev-1' } });
    await runSyncCycle({ backend: seeded.backend, localData: makeData('a'), applyRemote: () => true });
    record = seeded.record;
    const fake = makeFakeBackend(record, { pull: { kind: 'ok', data: stamped('b', 'other-mac'), etag: 'rev-2' } });
    const applied: AppData[] = [];
    const action = await runSyncCycle({
      backend: fake.backend,
      localData: stamped('a', 'this-mac'),
      applyRemote: (d) => (applied.push(d), true),
    });
    expect(action).toBe('pulled');
    expect(applied[0]).toMatchObject({ teams: [{ id: 'b' }], agentAccessStamp: 'this-mac' });
  });

  it('never leaves this device, and none is taken from another', async () => {
    const pushed: AppData[] = [];
    const push = (data: AppData): SyncPushOutcome => (pushed.push(data), { kind: 'ok', etag: 'rev-1' });
    const fake = makeFakeBackend(null, { pull: { kind: 'no-snapshot' }, push });
    await runSyncCycle({ backend: fake.backend, localData: stamped('a', 'this-mac'), applyRemote: () => true });
    const edited = makeFakeBackend(fake.record, { push });
    await runSyncCycle({ backend: edited.backend, localData: stamped('edited', 'this-mac'), applyRemote: () => true });
    expect(pushed).toHaveLength(2);
    for (const data of pushed) expect(data).not.toHaveProperty('agentAccessStamp');

    const applied: AppData[] = [];
    const first = makeFakeBackend(null, { pull: { kind: 'ok', data: stamped('b', 'other-mac'), etag: 'rev-1' } });
    await runSyncCycle({ backend: first.backend, localData: makeData('a'), applyRemote: (d) => (applied.push(d), true) });
    expect(applied[0]!.agentAccessStamp).toBeUndefined();
  });
});
