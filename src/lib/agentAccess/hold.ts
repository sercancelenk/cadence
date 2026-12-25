/**
 * While the main process seals the workspace again (a password change), the window does not know the new write
 * generation yet. A save in that moment is refused as a conflict and stops all saving, so agents wait until it is over.
 */
let holds = 0;

export async function withoutAgentWrites<T>(run: () => Promise<T>): Promise<T> {
  holds += 1;
  try {
    return await run();
  } finally {
    holds -= 1;
  }
}

export const agentWritesHeld = (): boolean => holds > 0;
