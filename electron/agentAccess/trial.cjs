'use strict';

/**
 * A trial of the agent connection for a development run: one tool that says whether Cadence is running and
 * unlocked, and nothing else. No note, task, list name or account detail is read here.
 *
 * It runs only in an unpackaged app started with CADENCE_AGENT_TRIAL=1. The client's secret is new on every
 * start and is removed with its file on quit.
 */

const crypto = require('crypto');
const path = require('path');
const { createAgentChannel } = require('./channel.cjs');
const { writeClientFile, removeClientFile } = require('./clientFile.cjs');
const { serveMcp } = require('./mcpSession.cjs');
const { SECRET_BYTES } = require('./protocol.cjs');

const TRIAL_CLIENT_ID = 'trial';

function isTrialRequested(isPackaged, env) {
  return isPackaged === false && env.CADENCE_AGENT_TRIAL === '1';
}

const quote = (value) => `'${value.replace(/'/g, `'\\''`)}'`;

/**
 * @param {{
 *   rootDir: string;
 *   helperPath: string;
 *   version: string;
 *   getLockState: () => { signedIn: boolean; contentAllowed: boolean };
 *   log: (message: string) => void;
 * }} deps
 */
async function startAgentTrial(deps) {
  const secret = crypto.randomBytes(SECRET_BYTES);
  const socketPath = path.join(deps.rootDir, 'agent.sock');

  const channel = createAgentChannel({
    socketPath,
    getClientSecret: (clientId) => (clientId === TRIAL_CLIENT_ID ? secret : null),
    log: deps.log,
    onSession: (session) => {
      deps.log('agent trial: a client connected');
      serveMcp({
        stream: session.stream,
        version: deps.version,
        registerTools: (server) => {
          server.registerTool(
            'cadence_status',
            {
              title: 'Cadence status',
              description: 'Says whether the Cadence app is running and unlocked. Reads no notes or tasks.',
              annotations: { readOnlyHint: true, openWorldHint: false },
            },
            async () => {
              const state = deps.getLockState();
              const lock = state.contentAllowed ? 'unlocked' : state.signedIn ? 'locked' : 'signed out';
              deps.log('agent trial: cadence_status answered');
              return { content: [{ type: 'text', text: `Cadence ${deps.version} is running and ${lock}.` }] };
            },
          );
        },
        onError: (err) => deps.log(`agent trial: ${err.message}`),
      });
    },
  });

  const started = await channel.start();
  if (!started.ok) {
    deps.log(`agent trial could not start: ${started.error}${started.detail ? ` (${started.detail})` : ''}`);
    return { ok: false, stop: () => {} };
  }
  const file = writeClientFile(deps.rootDir, { clientId: TRIAL_CLIENT_ID, secret, socketPath });
  deps.log(
    `agent trial is on. In another terminal:\n\n  claude mcp add cadence-trial -- ${quote(deps.helperPath)} mcp ${quote(file)}\n`,
  );
  return {
    ok: true,
    file,
    stop: () => {
      channel.stop();
      removeClientFile(deps.rootDir, TRIAL_CLIENT_ID);
    },
  };
}

module.exports = { isTrialRequested, startAgentTrial, TRIAL_CLIENT_ID };
