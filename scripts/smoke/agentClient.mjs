/**
 * One agent, for the checks: a helper process and a client that speaks MCP to it, the way agent apps do.
 */
import { spawn } from 'node:child_process';

/** Every helper that is still running. */
export const running = new Set();

/** @param {string} helper @param {string} clientFile @param {Record<string, string>} [env] what the agent app has in its environment */
export function startAgent(helper, clientFile, env = {}) {
  const child = spawn(helper, ['mcp', clientFile], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  running.add(child);
  child.on('exit', () => running.delete(child));
  child.stdin.on('error', () => {});
  const waiting = new Map();
  let text = '';
  let id = 0;
  const agent = { child, ended: new Promise((resolve) => child.on('exit', resolve)), answers: 0 };
  child.stdout.on('data', (chunk) => {
    text += chunk;
    for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n')) {
      const message = JSON.parse(text.slice(0, end));
      text = text.slice(end + 1);
      if (message.id === undefined) continue;
      agent.answers += 1;
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  agent.write = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  agent.ask = (method, params, ms = 20_000) =>
    new Promise((resolve, reject) => {
      id += 1;
      const timer = setTimeout(() => reject(new Error(`no answer to ${method}`)), ms);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      agent.write({ id, method, params });
    });
  agent.lastId = () => id;
  agent.open = async () => {
    const hello = await agent.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } });
    agent.write({ method: 'notifications/initialized' });
    return hello;
  };
  agent.tools = async () => (await agent.ask('tools/list')).result?.tools ?? [];
  agent.call = async (name = 'cadence_lists', args = {}, ms) => {
    const { result } = await agent.ask('tools/call', { name, arguments: args }, ms);
    return { error: result?.isError === true, text: result?.content?.[0]?.text ?? '' };
  };
  return agent;
}
