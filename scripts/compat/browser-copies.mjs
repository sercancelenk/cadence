/**
 * The window's IndexedDB, for the compatibility scripts and tests: where versions up to 2026.12.97 kept a second,
 * unencrypted copy of every image (src/lib/richTextAttachmentStore.ts). Just enough of the API for that file, held
 * in `dbs`: database name -> image id -> Blob.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** @param {{ beforeDelete?: (name: string, id: string) => void }} [hooks] `beforeDelete` may throw: the delete then fails. */
export function createBrowserStore(hooks = {}) {
  const dbs = new Map();
  const soon = (fn) => queueMicrotask(fn);
  const indexedDB = {
    databases: async () => [...dbs.keys()].map((name) => ({ name, version: 1 })),
    open(name) {
      const isNew = !dbs.has(name);
      if (isNew) dbs.set(name, new Map());
      const blobs = dbs.get(name);
      const db = {
        objectStoreNames: { contains: () => !isNew },
        createObjectStore: () => undefined,
        close: () => undefined,
        transaction() {
          const tx = { error: null };
          const requests = [];
          const request = (run) => {
            const req = {};
            requests.push(() => {
              req.result = run();
              req.onsuccess?.();
            });
            return req;
          };
          tx.objectStore = () => ({
            put: (blob, id) => request(() => void blobs.set(id, blob)),
            get: (id) => request(() => blobs.get(id)),
            getAllKeys: () => request(() => [...blobs.keys()]),
            count: () => request(() => blobs.size),
            delete: (id) =>
              request(() => {
                hooks.beforeDelete?.(name, id);
                blobs.delete(id);
              }),
          });
          soon(() => {
            try {
              for (const run of requests) run();
            } catch (err) {
              tx.error = err;
              tx.onerror?.();
              return;
            }
            tx.oncomplete?.();
          });
          return tx;
        },
      };
      const req = { result: db };
      soon(() => {
        if (isNew) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase(name) {
      const req = {};
      soon(() => {
        dbs.delete(name);
        req.onsuccess?.();
      });
      return req;
    },
  };
  return {
    dbs,
    indexedDB,
    async dump() {
      const out = {};
      for (const [name, blobs] of dbs) {
        out[name] = {};
        for (const [id, blob] of blobs) out[name][id] = Buffer.from(await blob.arrayBuffer()).toString('base64');
      }
      return out;
    },
    load(dumped) {
      for (const [name, blobs] of Object.entries(dumped)) {
        dbs.set(name, new Map(Object.entries(blobs).map(([id, b64]) => [id, new Blob([Buffer.from(b64, 'base64')], { type: 'image/png' })])));
      }
    },
  };
}

/** A build's own image store (src/lib/richTextAttachmentStore.ts), loaded into this process. */
export function loadAttachmentStore(buildRoot, outDir, tag) {
  const { buildSync } = require('esbuild');
  const outfile = path.join(outDir, `${tag}-attachment-store.cjs`);
  buildSync({
    entryPoints: [path.join(buildRoot, 'src', 'lib', 'richTextAttachmentStore.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'error',
  });
  return require(outfile);
}

/** What the image store needs of the browser and Node does not have. */
export class BlobReader {
  readAsDataURL(blob) {
    void blob.arrayBuffer().then((bytes) => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload?.();
    });
  }
}

/** The `window.cadence` calls the image store makes, answered by a harness (electron/testing/mainHarness.cjs). */
export const attachmentBridge = (h) => ({
  attachmentWrite: (p) => h.invoke('attachment:write', p),
  attachmentRead: (p) => h.invoke('attachment:read', p),
  accountSession: () => h.invoke('account:session'),
});

/** A folder as `{ files: path -> hash, contents: hash -> base64 }`: snapshots repeat most files. */
export function packFolder(root) {
  const files = {};
  const contents = {};
  for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const bytes = fs.readFileSync(full);
    const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24);
    contents[hash] = bytes.toString('base64');
    files[path.relative(root, full).split(path.sep).join('/')] = hash;
  }
  return { files, contents };
}

export function unpackFolder({ files, contents }, root) {
  for (const [name, hash] of Object.entries(files)) {
    const full = path.join(root, ...name.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.from(contents[hash], 'base64'));
  }
}
