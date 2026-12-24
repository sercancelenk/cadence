'use strict';

/**
 * Speaks MCP on one agent connection, with the official SDK. The SDK serves clients of the 2026-07-28 protocol
 * and older ones that open with `initialize`.
 */

const { McpServer } = require('@modelcontextprotocol/server');
const { StdioServerTransport, serveStdio } = require('@modelcontextprotocol/server/stdio');

/**
 * @param {{
 *   stream: import('stream').Duplex;
 *   version: string;
 *   instructions?: string;
 *   registerTools: (server: InstanceType<typeof McpServer>) => void;
 *   onError?: (error: Error) => void;
 * }} deps
 */
function serveMcp(deps) {
  return serveStdio(
    () => {
      const server = new McpServer(
        { name: 'cadence', version: deps.version },
        { capabilities: { tools: {} }, ...(deps.instructions ? { instructions: deps.instructions } : {}) },
      );
      deps.registerTools(server);
      return server;
    },
    { transport: new StdioServerTransport(deps.stream, deps.stream), onerror: deps.onError ?? (() => {}) },
  );
}

module.exports = { serveMcp };
