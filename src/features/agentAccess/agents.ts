import { t } from '../../lib/i18n';

/** `covers`: where one connection of this kind works, as far as its maker documents it. Labels are for the screen only. */
export const AGENTS = [
  { kind: 'codex', label: t('ChatGPT and Codex'), covers: t('The ChatGPT app (Work on this computer, and Codex), the terminal and your editor') },
  { kind: 'claude-code', label: 'Claude Code', covers: t('The terminal, and the Code tab of the Claude app') },
  { kind: 'cursor', label: 'Cursor', covers: t('The Cursor app and its terminal agent') },
  { kind: 'opencode', label: 'OpenCode', covers: t('You add it yourself') },
  { kind: 'other', label: t('Another assistant (MCP)'), covers: t('You add it yourself') },
];

export const agentName = (kind: string): string | undefined => AGENTS.find((a) => a.kind === kind)?.label;
