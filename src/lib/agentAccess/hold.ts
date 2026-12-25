import { trackUserOperation } from '../pendingSaveFlush';

/**
 * While the main process seals the workspace again (a password change), the window does not know the new write
 * generation yet. A save in that moment is refused as a conflict and stops all saving, so agents wait until it is over.
 * The same goes while a backup replaces the workspace: what is added then is dropped with the workspace it was added to.
 * Quick capture waits too; its text stays in its window.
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

/** An import or restore, from before the workspace is replaced until the new one is on screen. A quit or sign-out waits. */
export const replacingWorkspace = <T>(run: () => Promise<T>): Promise<T> => withoutAgentWrites(() => trackUserOperation(run));

export const agentWritesHeld = (): boolean => holds > 0;
