/** `covers`: where one connection of this kind works, as far as its maker documents it. */
export const AGENTS = [
  { kind: 'claude-code', label: 'Claude Code', covers: 'In the terminal, and in the Code tab of the Claude app' },
  { kind: 'claude-app', label: 'Claude Desktop', covers: 'Your chats in the Claude app on this Mac' },
  { kind: 'codex', label: 'Codex', covers: 'In the terminal, in your editor, and in the ChatGPT app: Codex, and Work on this computer' },
  { kind: 'cursor', label: 'Cursor', covers: 'In the Cursor app and its terminal agent' },
  { kind: 'opencode', label: 'OpenCode', covers: 'You add it yourself' },
  { kind: 'other', label: 'Another agent (MCP)', covers: 'You add it yourself' },
];

export const agentLabel = (kind: string): string => AGENTS.find((a) => a.kind === kind)?.label ?? 'the agent';
