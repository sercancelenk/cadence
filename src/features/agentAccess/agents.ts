export const AGENTS = [
  { kind: 'claude-code', label: 'Claude Code' },
  { kind: 'codex', label: 'Codex' },
  { kind: 'cursor', label: 'Cursor' },
  { kind: 'opencode', label: 'OpenCode' },
  { kind: 'other', label: 'Another agent (MCP)' },
];

export const agentLabel = (kind: string): string => AGENTS.find((a) => a.kind === kind)?.label ?? 'the agent';
