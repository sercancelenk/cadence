import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
type Cipher = (data: Buffer) => Buffer;
const p = require('./protocol.cjs') as {
  VECTOR: { secret: Buffer; clientId: string; helperNonce: Buffer; appNonce: Buffer; plain: Buffer };
  MAX_FRAME: number;
  deriveSession: (s: Buffer, id: string, h: Buffer, a: Buffer) => Record<'serverProof' | 'clientProof' | 'toAppKey' | 'toHelperKey', Buffer>;
  createSealer: (key: Buffer) => Cipher;
  createOpener: (key: Buffer) => Cipher;
  encodeFrame: Cipher;
  createFrameReader: (limit: () => number) => { push: (c: Buffer) => void; next: () => Buffer | null };
  parseHello: (f: Buffer) => { clientId: string; nonce: Buffer } | null;
  parseFinish: (f: Buffer) => Buffer | null;
};
const { VECTOR: V } = p;
const session = () => p.deriveSession(V.secret, V.clientId, V.helperNonce, V.appNonce);
const json = (v: unknown) => Buffer.from(JSON.stringify(v));

describe('agent protocol', () => {
  it('the helper gives a client the same instructions while Cadence is closed', () => {
    const swift = fs.readFileSync(path.join(__dirname, 'native', 'main.swift'), 'utf8');
    const list = swift.slice(swift.indexOf('let instructions = ['), swift.indexOf('].joined(separator: " ")'));
    const said = [...list.matchAll(/^\s+"(.*)",$/gm)].map((m) => m[1]).join(' ');
    expect(said).toBe(require('./tools.cjs').INSTRUCTIONS);
  });

  it('produces the pinned values, and the native helper checks the same ones', () => {
    const keys = session();
    const seal = p.createSealer(keys.toAppKey);
    const expected = {
      serverProof: '8b2f8ce018cc9ca358bb48bff58b802b4234d5fc2965256e2e6df1c35d8b9919',
      clientProof: '50ba67d89d19f9bb50eb47fdef1adefe2e9daa1e94facc40d86c80c9a38d825c',
      toAppKey: '4fb22b7d9339b232413b21a46960e900e8cee3ab6258c8174e7c4b4e7f4c06b8',
      toHelperKey: '1a7aa2dd22f3009d1d2f6d28fc451fa00ea0d4528211aa1022c51facd43f1da1',
      first: '768a88d8ab1a4418f6e104a97f7da0a62e8dd896fa7448',
      second: 'c61964364e570980395c20a67d1304af4825af0203a6b4',
    };
    expect({
      serverProof: keys.serverProof.toString('hex'),
      clientProof: keys.clientProof.toString('hex'),
      toAppKey: keys.toAppKey.toString('hex'),
      toHelperKey: keys.toHelperKey.toString('hex'),
      first: seal(V.plain).toString('hex'),
      second: seal(V.plain).toString('hex'),
    }).toEqual(expected);
    const swift = fs.readFileSync(path.join(__dirname, 'native', 'main.swift'), 'utf8');
    for (const value of Object.values(expected)) expect(swift).toContain(value);
  });

  it('opens frames in order and refuses a changed, repeated or skipped one', () => {
    const key = session().toAppKey;
    const seal = p.createSealer(key);
    const [a, b] = [seal(Buffer.from('a')), seal(Buffer.from('b'))];
    const open = p.createOpener(key);
    expect(open(a).toString()).toBe('a');
    expect(() => open(a)).toThrow();
    expect(() => p.createOpener(key)(b)).toThrow();
    const changed = Buffer.from(a);
    changed[0] ^= 1;
    expect(() => p.createOpener(key)(changed)).toThrow();
    expect(() => p.createOpener(session().toHelperKey)(a)).toThrow();
  });

  it('gives other keys for another nonce, client or secret', () => {
    const base = session().toAppKey;
    expect(p.deriveSession(V.secret, V.clientId, V.helperNonce, V.helperNonce).toAppKey).not.toEqual(base);
    expect(p.deriveSession(V.secret, 'codex', V.helperNonce, V.appNonce).serverProof).not.toEqual(session().serverProof);
    expect(p.deriveSession(V.helperNonce, V.clientId, V.helperNonce, V.appNonce).toAppKey).not.toEqual(base);
  });

  it('reads frames cut at any byte, and several at once', () => {
    const wire = Buffer.concat([p.encodeFrame(Buffer.from('one')), p.encodeFrame(Buffer.from('second'))]);
    for (let cut = 0; cut <= wire.length; cut += 1) {
      const reader = p.createFrameReader(() => 100);
      const got: string[] = [];
      for (const part of [wire.subarray(0, cut), wire.subarray(cut)]) {
        reader.push(part);
        for (let f = reader.next(); f; f = reader.next()) got.push(f.toString());
      }
      expect(got).toEqual(['one', 'second']);
    }
  });

  it('refuses an empty or oversized frame from its length alone', () => {
    for (const length of [0, 101, 0xffffffff]) {
      const reader = p.createFrameReader(() => 100);
      const head = Buffer.alloc(4);
      head.writeUInt32BE(length);
      reader.push(head);
      expect(() => reader.next()).toThrow('bad frame length');
    }
  });

  it('accepts only a well-formed hello and finish', () => {
    const nonce = V.helperNonce.toString('base64');
    expect(p.parseHello(json({ v: 1, client: 'codex', nonce }))).toEqual({ clientId: 'codex', nonce: V.helperNonce, lazy: false });
    expect(p.parseHello(json({ v: 1, client: 'codex', nonce, lazy: true }))?.lazy).toBe(true);
    for (const bad of [
      { v: 2, client: 'codex', nonce },
      { v: 1, client: '../codex', nonce },
      { v: 1, client: '', nonce },
      { v: 1, client: 'codex', nonce: 'AAAA' },
      { v: 1, client: 'codex', nonce: `${nonce}\n` },
      { v: 1, client: 'codex' },
      [],
      null,
    ]) {
      expect(p.parseHello(json(bad))).toBeNull();
    }
    expect(p.parseHello(Buffer.from('not json'))).toBeNull();
    expect(p.parseFinish(json({ proof: nonce }))).toEqual(V.helperNonce);
    expect(p.parseFinish(json({ proof: 'AAAA' }))).toBeNull();
  });
});
