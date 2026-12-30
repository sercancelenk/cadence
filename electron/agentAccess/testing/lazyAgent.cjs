'use strict';

/**
 * An agent with a helper that behaves like `native/main.swift`, for tests with more of them than there can be programs: it
 * connects when it asks something, gives an unused connection back when Cadence says so, and connects again with its next
 * question. The real helper is checked by scripts/check-agent-helper.mjs.
 */

const { connectHelper } = require('./referenceHelper.cjs');

const line = (message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`;
const HELLO = line({ id: 'hello', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
const READY = line({ method: 'notifications/initialized' });

/** @param {{ clientId: string; secret: Buffer; socketPath: string }} client */
function createLazyAgent(client) {
  /** @type {Promise<{ socket: import('net').Socket; send: (plain: string) => void }> | null} */
  let link = null;
  let id = 0;
  const open = new Map();
  const agent = { connects: 0, lost: 0 };

  function connect() {
    agent.connects += 1;
    let text = '';
    let mine;
    const opened = connectHelper(
      client,
      (plain) => {
        text += plain;
        for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n')) {
          const message = JSON.parse(text.slice(0, end));
          text = text.slice(end + 1);
          if (message.method === 'cadence/let_go') {
            if (open.size === 0 && link === mine) {
              link = null;
              void mine.then((l) => l.socket.destroy());
            }
          } else if (open.has(message.id)) {
            open.get(message.id).resolve(message);
            open.delete(message.id);
          }
        }
      },
      { lazy: true },
    );
    mine = opened.then((l) => {
      l.socket.on('close', () => {
        if (link !== mine) return;
        link = null;
        agent.lost += open.size;
        for (const { reject } of open.values()) reject(new Error('the connection ended before the answer'));
        open.clear();
      });
      l.send(HELLO + READY);
      return l;
    });
    return mine;
  }

  async function reach() {
    for (let tries = 0; ; tries += 1) {
      try {
        return await (link ??= connect());
      } catch (err) {
        link = null;
        if (tries >= 4) throw err;
        await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** tries));
      }
    }
  }

  agent.ask = async (method, params) => {
    id += 1;
    const mine = id;
    const answer = new Promise((resolve, reject) => open.set(mine, { resolve, reject }));
    answer.catch(() => {});
    (await reach()).send(line({ id: mine, method, params }));
    return answer;
  };
  agent.call = async (name = 'cadence_lists', args = {}) => {
    try {
      await reach();
    } catch {
      return { error: true, text: 'Cadence did not take the connection.' };
    }
    const { result } = await agent.ask('tools/call', { name, arguments: args });
    return { error: result?.isError === true, text: result?.content?.[0]?.text ?? '' };
  };
  /** Connects and stays there, as a chat does that was opened and left. */
  agent.open = () => reach();
  agent.isConnected = () => link !== null;
  agent.kill = () => void link?.then((l) => l.socket.destroy(), () => {});
  return agent;
}

module.exports = { createLazyAgent };
