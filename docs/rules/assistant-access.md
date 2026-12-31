# ASSISTANT ACCESS KEEPS SERVING (non-negotiable)

The user connected the assistant. Whatever its program does with connections and requests is ours to handle: never tell the
user, or count on the agent, to behave.

1. **A limit never cuts off the user's own assistant in ordinary use.** Not because of older chats, not after days, not after
   a restart of either side. What is not used is let go so that what is used goes on; what comes too fast waits its turn.
2. **Cost follows what is at work now**, never how much was ever opened. No fix is "raise the number".
3. **Every question gets an answer or a reason.** An empty list, a silent close or a hang is a bug. The reason says whether
   anything was changed and what to do next.
4. **A change is made once or not at all.** A request that was cut off is never sent again by itself.
5. **Nobody pays for another.** One client that floods, stalls or opens connections without end takes nothing from the others.
6. **Opening Cadence is not opening its data.** A question may start the app when the user quit it, never unlock it, show a window
   or take the user out of what they do. Only a tool call of a client that is not paused does, and never against the user: not right
   after a quit and much later when the user quit one they never looked at (a crash or Force Quit says nothing, so it does not count), not over a running copy (a second start can end a busy one, with unsaved text), not over and over.
7. **None of this loosens a guard.** The lock, the PIN, the open lists, masking, pauses, the questions after many records or
   changes, and the activity record stay as strong as they are. Changing one of them needs the owner's word.

Before adding or changing a limit or timeout in `electron/agentAccess/`, answer in the code: what happens when it is reached in
ordinary use, and what do the agent and the user see?

Checked before every release; any red, no release:

- `electron/agentAccess/manyAgents.test.ts` (in `npx vitest run`): many idle chats, a client that misbehaves, restarts, killed helpers.
- `npm run check:agent-helper` (CI job `agent-helper`): the real helper program, built from its Swift source.
- CI with the profile `desktop`: the packaged app on a Mac, opened by a question after a quit (`scripts/smoke/agentStart.mjs`).
