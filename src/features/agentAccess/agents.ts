/** `covers`: where one connection of this kind works, as far as its maker documents it. */
export const AGENTS = [
  { kind: 'codex', label: 'ChatGPT and Codex', covers: 'The ChatGPT app (Work on this computer, and Codex), the terminal and your editor' },
  { kind: 'claude-code', label: 'Claude Code', covers: 'The terminal, and the Code tab of the Claude app' },
  { kind: 'cursor', label: 'Cursor', covers: 'The Cursor app and its terminal agent' },
  { kind: 'opencode', label: 'OpenCode', covers: 'You add it yourself' },
  { kind: 'other', label: 'Another assistant (MCP)', covers: 'You add it yourself' },
];

export const agentName = (kind: string): string | undefined => AGENTS.find((a) => a.kind === kind)?.label;
