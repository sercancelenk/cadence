'use strict';

/**
 * Speaks MCP on one agent connection, with the official SDK. The SDK serves clients of the 2026-07-28 protocol
 * and older ones that open with `initialize`.
 */

const { McpServer } = require('@modelcontextprotocol/server');
const { StdioServerTransport, serveStdio } = require('@modelcontextprotocol/server/stdio');
const { gateLines, createClientPace } = require('./lineGate.cjs');

/** Told to a helper that connects again by itself when its agent asks something (`lazy` in its hello). */
const LET_GO = `${JSON.stringify({ jsonrpc: '2.0', method: 'cadence/let_go' })}\n`;

/** Ends the connection with the MCP side: left open, it would take messages that nobody answers, and never be freed. */
class SessionTransport extends StdioServerTransport {
  constructor(lines, stream) {
    super(lines, stream);
    this.lines = lines;
    this.stream = stream;
  }
  async close() {
    await super.close();
    this.lines.destroy();
    this.stream.end();
    // What still comes in is dropped; unread, it would keep the stream from closing.
    this.stream.resume();
  }
}

/**
 * @param {{
 *   stream: import('stream').Duplex;
 *   version: string;
 *   instructions?: string;
 *   registerTools: (server: InstanceType<typeof McpServer>) => void;
 *   pace?: ReturnType<typeof createClientPace>;
 *   onError?: (error: Error) => void;
 * }} deps pace: shared by all connections of one client
 * @returns {{ isWaiting: () => boolean }} whether something the agent sent waits its turn
 */
function serveMcp(deps) {
  const onError = deps.onError ?? (() => {});
  // Calls that end while the agent does not read each wait for it.
  deps.stream.setMaxListeners(0);
  const lines = gateLines(deps.stream, { pace: deps.pace ?? createClientPace(), onTooLong: () => onError(new Error('a message was too long')) });
  serveStdio(
    () => {
      const server = new McpServer(
        { name: 'cadence', version: deps.version },
        { capabilities: { tools: {} }, ...(deps.instructions ? { instructions: deps.instructions } : {}) },
      );
      deps.registerTools(server);
      return server;
    },
    { transport: new SessionTransport(lines, deps.stream), onerror: onError },
  );
  return { isWaiting: lines.isWaiting };
}

module.exports = { serveMcp, LET_GO };
