/**
 * Settings Preferences shell navigation — categories map to existing
 * CollapsibleCard hash ids so deep links (`/settings#pin`) keep working.
 */

import { t, uiLanguage } from './i18n';

export type SettingsCategoryId =
  | 'appearance'
  | 'sidebar'
  | 'account'
  | 'data'
  | 'integrations'
  | 'background'
  | 'shortcuts'
  | 'about';

export type SettingsCategoryDef = {
  id: SettingsCategoryId;
  label: string;
  description: string;
  /** Card / section ids that belong here (also used as hash deep links). */
  hashes: readonly string[];
  /** Extra terms for the Preferences search box. */
  keywords: readonly string[];
  /** Turkish terms, searched only when the interface is Turkish, so English results stay as they were. Lower case. */
  keywordsTr?: readonly string[];
};

export const SETTINGS_CATEGORIES: readonly SettingsCategoryDef[] = [
  {
    id: 'appearance',
    label: t('Appearance'),
    description: t('Theme, app & menus size, and editor text on this device.'),
    hashes: ['appearance'],
    keywords: [
      'language',
      'dil',
      'türkçe',
      'turkish',
      'english',
      'theme',
      'dark',
      'light',
      'system',
      'font',
      'serif',
      'mono',
      'zoom',
      'scale',
      'size',
      'display',
      'menus',
      'editor',
      'chrome',
      'break',
      'reminder',
      'games',
    ],
    keywordsTr: [
      'görünüm',
      'tema',
      'karanlık',
      'koyu',
      'aydınlık',
      'yazı tipi',
      'yakınlaştırma',
      'yazı boyutu',
      'ölçek',
      'menüler',
      'düzenleyici',
      'mola',
      'hatırlatıcı',
      'oyunlar',
      'ingilizce',
    ],
  },
  {
    id: 'sidebar',
    label: t('Sidebar'),
    description: t('Choose which places the sidebar shows.'),
    hashes: ['sidebar'],
    keywords: [
      'sidebar',
      'navigation',
      'customize',
      'hide',
      'show',
      'agenda',
      'sketch',
      'document',
      'json',
      'yaml',
      'teams',
      'time',
      'diagram',
    ],
    keywordsTr: [
      'kenar çubuğu',
      'gezinme',
      'özelleştir',
      'gizle',
      'göster',
      'ajanda',
      'çizim',
      'belge',
      'ekipler',
      'zaman takibi',
      'diyagram',
    ],
  },
  {
    id: 'account',
    label: t('Account & security'),
    description: t('Sign-in, recovery codes, and PIN lock on this device.'),
    hashes: ['stay-signed-in', 'recovery-codes', 'pin'],
    keywords: ['password', 'session', 'lock', 'pin', 'recovery', 'security', 'login'],
    keywordsTr: ['hesap', 'güvenlik', 'parola', 'şifre', 'oturum', 'giriş', 'kilit', 'kurtarma kodu'],
  },
  {
    id: 'data',
    label: t('Data & backup'),
    description: t('Snapshots, export, restore, and local storage.'),
    hashes: ['backups', 'storage'],
    keywords: ['backup', 'export', 'import', 'restore', 'snapshot', 'cache', 'disk'],
    keywordsTr: ['veri', 'yedek', 'yedekle', 'dışa aktar', 'içe aktar', 'geri yükle', 'anlık kopya', 'önbellek', 'depolama'],
  },
  {
    id: 'integrations',
    label: t('Integrations'),
    description: t('AI assistant, AI agents on this Mac, and OS reminders.'),
    hashes: ['ai', 'agent-access', 'reminders'],
    keywords: ['openai', 'anthropic', 'reminder', 'notification', 'api', 'agent', 'mcp', 'claude code', 'codex', 'cursor', 'cli', 'terminal'],
    keywordsTr: ['yapay zekâ', 'yapay zeka', 'asistan', 'ajan', 'bildirim', 'hatırlatıcı', 'entegrasyon', 'bağlantı'],
  },
  {
    id: 'background',
    label: t('Background & menu bar'),
    description: t('Menu bar icon, running in the background, and opening at login.'),
    hashes: ['background'],
    keywords: ['tray', 'menu bar', 'dock', 'login', 'startup', 'background', 'close', 'quit', 'focus'],
    keywordsTr: ['arka plan', 'menü çubuğu', 'başlangıç', 'açılışta', 'oturum açılışı', 'kapat', 'çıkış', 'odak'],
  },
  {
    id: 'shortcuts',
    label: t('Keyboard shortcuts'),
    description: t('Cadence’s shortcuts, including the ones that work from any app.'),
    hashes: ['shortcuts'],
    keywords: ['shortcut', 'keyboard', 'keymap', 'hotkey', 'keys', 'global', 'accelerator'],
    keywordsTr: ['kısayol', 'klavye', 'tuş', 'kısayol tuşu', 'genel kısayol'],
  },
  {
    id: 'about',
    label: t('About'),
    description: t('App profile, version, updates, and the user guide.'),
    hashes: ['app-profile', 'version', 'user-guide', 'updates'],
    keywords: ['version', 'update', 'guide', 'help', 'preset', 'profile', 'personal', 'work'],
    keywordsTr: ['hakkında', 'sürüm', 'güncelleme', 'kılavuz', 'yardım', 'profil', 'kişisel', 'iş profili'],
  },
] as const;

export function categoryIdForHash(hash: string): SettingsCategoryId | null {
  const h = hash.replace(/^#/, '').trim();
  if (!h) return null;
  for (const cat of SETTINGS_CATEGORIES) {
    if (cat.id === h || cat.hashes.includes(h)) return cat.id;
  }
  return null;
}

export function defaultHashForCategory(id: SettingsCategoryId): string {
  const cat = SETTINGS_CATEGORIES.find((c) => c.id === id);
  return cat?.hashes[0] ?? id;
}

export function categoryMatchesQuery(cat: SettingsCategoryDef, query: string): boolean {
  // Not locale-aware on purpose; only the combining dot that "İ" leaves behind is dropped, so a Turkish "İ" finds "i".
  const q = query.trim().toLowerCase().replace(/\u0307/g, '');
  if (!q) return true;
  if (cat.label.toLowerCase().replace(/\u0307/g, '').includes(q)) return true;
  if (cat.description.toLowerCase().replace(/\u0307/g, '').includes(q)) return true;
  if (cat.hashes.some((h) => h.toLowerCase().includes(q))) return true;
  const keywords = uiLanguage === 'tr' && cat.keywordsTr ? [...cat.keywords, ...cat.keywordsTr] : cat.keywords;
  return keywords.some((k) => k.includes(q) || q.includes(k));
}
