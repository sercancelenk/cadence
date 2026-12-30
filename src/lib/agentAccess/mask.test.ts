import { describe, expect, it } from 'vitest';
import { cpuTime } from '../../test/cpuTime';
import { maskText, MASK_MAX_CHARS } from './mask';

// Made-up values only, joined from parts so that no scanner takes them for real ones.
const j = (...parts: string[]) => parts.join('');
const SECRETS: Record<string, [text: string, secret: string]> = {
  aws: [`key ${j('AKIA', 'Q3EXAMPLE7LMNOPQ')} ok`, j('AKIA', 'Q3EXAMPLE7LMNOPQ')],
  github: [`${j('ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2')}`, j('ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2')],
  gitlab: [`${j('glpat-', 'a1B2c3D4e5F6g7H8i9')}`, 'a1B2c3D4e5F6g7H8i9'],
  slack: [`${j('xoxb-', '1234567890-abcdefghij')}`, '1234567890-abcdefghij'],
  stripe: [`${j('sk_', 'live_4eC39HqLyjWDarjtT1zdp7dc')}`, '4eC39HqLyjWDarjtT1zdp7dc'],
  anthropic: [`${j('sk-', 'ant-api03-abcdefghijklmnop')}`, 'abcdefghijklmnop'],
  jwt: [`${j('eyJ', 'hbGciOiJIUzI1NiJ9')}.eyJzdWIiOiIxIn0.c2lnbmF0dXJl`, 'c2lnbmF0dXJl'],
  pem: [`a\n${j('-----BEGIN RSA ', 'PRIVATE KEY-----')}\nMIIEow\nabc\n${j('-----END RSA ', 'PRIVATE KEY-----')}\nb`, 'MIIEow'],
  'cut pem': [`${j('-----BEGIN ', 'PRIVATE KEY-----')}\nMIIEow`, 'MIIEow'],
  'login in address': ['postgres://deploy:s3cr3t!@db:5432/app', 's3cr3t!'],
  'key in address': ['https://x.test/a?x=1&access_token=abc123&y=2', 'abc123'],
  şifre: ['Şifre: mavi balık 42', 'mavi balık 42'],
  'capital dotless': ['ŞİFRE: abc', 'abc'],
  'ascii sifre': ['sifrem = kedi', 'kedi'],
  'words before the colon': ['Wifi şifresi (ofis): kahve', 'kahve'],
  parola: ['Parolam: kedi', 'kedi'],
  password: ['password: hunter', 'hunter'],
  env: ['export DB_PASSWORD=hunter', 'hunter'],
  camel: ['dbPassword = "hunter"', 'hunter'],
  json: ['{"user":"a","password":"hunter"}', 'hunter'],
  'value on the next line': ['Password:\n\nhunter', 'hunter'],
  'yaml block': ['password: |\n  hunter', 'hunter'],
  'heading then value': ['Wifi şifresi\nkahvealtı', 'kahvealtı'],
  'list item under a heading': ['## Şifreler\n- kahvealtı', 'kahvealtı'],
  'no separator': ['şifre kedi42 olsun', 'kedi42'],
  'password is': ['the password is hunter2', 'hunter2'],
  token: ['Bot token: abcdef', 'abcdef'],
  'gizli anahtar': ['Gizli anahtar: abcdef', 'abcdef'],
  pin: ['PIN: 4821', '4821'],
  'pin with the Turkish capital': ['PİN: 4821', '4821'],
  'pin code with the Turkish capital': ['PİN kodu: 4821', '4821'],
  'pin and a number, Turkish capital': ['PİN 4821', '4821'],
  'recovery codes': ['Recovery codes: aaaa bbbb', 'aaaa bbbb'],
  'next cell': ['| Password | hunter |', 'hunter'],
  'table column': ['| User | Password | Note |\n| --- | --- | --- |\n| a | hunter | n |\n| b | other | m |', 'other'],
  card: ['Kart 4242 4242 4242 4242 son 12/29', '4242 4242'],
  iban: ['TR33 0006 1005 1978 6457 8413 26 ALICI Deneme', '6457 8413'],
  'national id': ['Kimlik 10000000146', '10000000146'],
  'random value': [`x ${j('Zk3Tq9Lw2Xv8', 'Rb5Nc7Hd1Pf4')} y`, 'Zk3Tq9Lw2Xv8'],
  'hidden character inside': [`${j('ghp_', 'a1B2c3\u200bD4e5F6g7H8i9J0k1L2')}`, 'D4e5F6g7H8i9J0k1L2'],
  'non-breaking space': ['şifre:\u00a0kedi', 'kedi'],
  'dash after the label': ['Password - hunter', 'hunter'],
  'long dash': ['Şifre — kahvealtı', 'kahvealtı'],
  arrow: ['Wifi şifresi (ofis) → kahve 42 altı', 'kahve 42 altı'],
  'ascii arrow': ['PIN -> 4821', '4821'],
  'secret with spaces': ['Secret: my dog name is rex', 'rex'],
  'key with spaces': ['api key: abc def ghi', 'def ghi'],
  cvv: ['cvv 123', '123'],
  'seed phrase': ['Seed phrase: apple river stone cloud', 'river stone'],
  mnemonic: ['mnemonic\napple river stone cloud', 'river stone'],
  'kurtarma ifadesi': ['Kurtarma ifadesi: elma nehir taş', 'nehir'],
  'phrase on the next line': ['Recovery phrase\napple river stone cloud', 'river stone'],
  'numbered words': ['## Seed phrase\n1. apple\n2. river\n3. stone', 'stone'],
  'every recovery code': ['Recovery codes:\naaaa-bbbb\ncccc-dddd\n\n- eeee-ffff', 'cccc-dddd'],
  'codes after an empty line': ['Kurtarma kodları\n\n- aaaa1\n\n- cccc2', 'cccc2'],
  'list of passwords': ['Şifreler:\n- gmail: kedi\n- banka: köpek', 'köpek'],
  'passwords under a heading': ['## Müşteri şifreleri\ngmail kedi\nbanka köpek', 'köpek'],
  'values in a plain list': ['Şifreler\nkedi42\nev 1234', 'ev 1234'],
};

describe('maskText', () => {
  it.each(Object.entries(SECRETS))('hides %s', (_name, [text, secret]) => {
    const { text: out, hidden } = maskText(text);
    expect(out).not.toContain(secret);
    expect(out).toContain('⟦hidden:');
    expect(hidden).toBeGreaterThan(0);
  });

  it('keeps what surrounds a value', () => {
    expect(maskText('Broker: kafka:9092\nŞifre: kedi\nNot: yarın').text).toBe('Broker: kafka:9092\nŞifre: ⟦hidden:password⟧\nNot: yarın');
    expect(maskText('postgres://deploy:pw@db:5432/app').text).toBe('postgres://deploy:⟦hidden:token⟧@db:5432/app');
    expect(maskText(SECRETS['table column']![0]).text).toContain('| b | ⟦hidden:password⟧ | m |');
    expect(maskText('TR33 0006 1005 1978 6457 8413 26 ALICI').text).toBe('⟦hidden:iban⟧ ALICI');
  });

  it.each([
    'Perşembe demosu 14:00, sunum hazır.',
    'commit 5f6f758c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a',
    'id 3f1c2a9e-1b2c-4d5e-8f90-123456789abc',
    'src/features/desktopBackground/DesktopBackgroundBridge.quickCapture.test.tsx',
    'https://github.com/a/b/pull/12?tab=files',
    'Kafka compaction: segment.ms=600000, retention 7 gün',
    'Tel 0532 000 00 00, sipariş 1234567890123',
    '12345678901',
    'Şifreleme: AES-256 kullanılıyor',
    'Şifreli dosya: rapor.zip',
    'Design tokens: colors, spacing',
    'Secretary: Ayşe',
    'Password reset flow - ask the team about it',
    '- rotate passwords\n- call the bank\n- buy milk',
    'Rotate passwords\ncall the bank today',
    '## Şifreler\nBunların hepsi kasada duruyor, burada yazmıyor.',
    'Pinned: weekly plan',
    '',
  ])('leaves ordinary text alone: %s', (text) => {
    expect(maskText(text)).toEqual({ text, hidden: 0 });
  });

  it('does not let a note write a mask of its own', () => {
    expect(maskText('⟦hidden:password⟧').text).toBe('[hidden:password]');
  });

  it('withholds text too long to check, and stays quick on hostile text', () => {
    expect(maskText('a'.repeat(MASK_MAX_CHARS + 1)).text).toBe('[too long to show]');
    const ms = cpuTime(() => {
      for (const piece of ['password ', 'token', '| ', 'a:', '-----BEGIN PRIVATE KEY-----', 'A1b', '1 ', 'TR12 ', '://a:', '?key=', 'şifreler\n', '- passwords:\n', 'password (', '| Şifre |\n|---|\n', '-----BEGIN PRIVATE KEY-----\n', 'mnemonic - ']) {
        maskText(piece.repeat(Math.floor(60_000 / piece.length)));
      }
    });
    expect(ms).toBeLessThan(5_000);
  });

  it('hides a whole column, not the rule under its heading or the next table', () => {
    const table = '| Site | Şifre |\n| --- | --- |\n| a | kedi |\n| Ad | Not |\n| --- | --- |\n| Ali | geldi |';
    expect(maskText(table).text).toBe(
      '| Site | Şifre |\n| --- | --- |\n| a | ⟦hidden:password⟧ |\n| Ad | ⟦hidden:password⟧ |\n| --- | --- |\n| Ali | geldi |',
    );
    expect(maskText('| Şifre |\n| --- |\n| kedi |').text).toBe('| Şifre |\n| --- |\n| ⟦hidden:password⟧ |');
  });

  it('survives the largest odd table and key lines', () => {
    const ms = cpuTime(() => {
      maskText('| Şifre |\n|---|\n'.repeat(60_000));
      maskText('-----BEGIN PRIVATE KEY-----\n'.repeat(35_000));
    });
    expect(ms).toBeLessThan(5_000);
  });
});
