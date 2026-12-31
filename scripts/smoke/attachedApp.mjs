/**
 * Drives a packaged Cadence that this script did not start: one that macOS opened. Node's own signal turns on its debugger
 * for this computer, so nothing for tests is in the app. Playwright can only drive what it starts itself.
 */
import { setTimeout as sleep } from 'node:timers/promises';

export async function attach(pid, port = 9229) {
  let target;
  for (let i = 0; i < 60 && !target; i += 1) {
    if (i % 10 === 0) process.kill(pid, 'SIGUSR1');
    await sleep(250);
    target = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l[0]?.webSocketDebuggerUrl, () => undefined);
  }
  if (!target) throw new Error('the app does not answer the debugger');
  const socket = new WebSocket(target);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('no connection to the debugger'));
  });
  const waiting = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  };
  socket.onclose = () => {
    for (const done of waiting.values()) done({ error: { message: 'the app ended' } });
    waiting.clear();
  };
  /** Runs `body` in the main process, with `electron` and `arg`. */
  async function main(body, arg) {
    const expression = `(async () => { const electron = require('electron'); const arg = ${JSON.stringify(arg ?? null)}; ${body} })()`;
    const { result, error } = await new Promise((resolve) => {
      id += 1;
      waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true } }));
    });
    if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description ?? 'failed in the app');
    return result.result.value;
  }
  return {
    main,
    /** Runs `code` in the page of the main window. */
    page: (code) => main('return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(arg)', code),
    detach: () => socket.close(),
  };
}
