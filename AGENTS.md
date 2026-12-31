PROJECT MAP:
- Stack: Electron + React + TypeScript (local-first notes app).
- Entry: electron/main.cjs (Main), src/ (Renderer).
- Core model: src/core/model/ — data schema + persistence. **ZERO DATA LOSS ZONE.**
- Features: src/features/notes/ (editor, version history, lock, sync).
- Lib: src/lib/ (rich text import, attachment index, auto-sync, dataIntegrity).
- Persistence: encrypted per-user JSON under Electron userData (`Cadence` / `Cadence (Dev)`); rolling `backups/<userId>/`. Migrations must be expand-only; never wipe notes/todos on upgrade.
- Test: *.test.ts colocated. Run: `npx vitest run` / `npm run typecheck`.
- Conventions: strict TS no `any`, [naming, state mgmt yaklaşımın].
- LANGUAGE: Communicate with me in Turkish or English. Keep all code, identifiers, comments, and git commit messages in English.
- Always begin every reply, thought, follow up, thinking etc with a line: `🧭 Active rules: <names of the rules in docs/rules/ currently applied>`.

# TRUST INVARIANT (sacred)

**The #1 product promise is: users never lose their data — especially across version transitions.**

- No schema/UI/sync change may delete, empty, or silently replace notes/todos.
- Upgrades are additive or dual-read; failed loads must block persist, not save an empty scaffold.
- Every change must keep working for data written by the current release and by every release from 2026.10.82 onward (the support floor; it only moves by an explicit owner decision): `docs/COMPATIBILITY.md` (fixtures in `electron/compat/`, run `npx vitest run electron/compat` after touching persistence, backup, auth or file formats).
- Backups, restores, imports, exports and key changes follow `docs/BACKUP-RECOVERY-STANDARD.md` (rules B1–B10, guarded by `electron/backupRecoveryStandard.test.ts`).
- Report only verified facts: `docs/rules/no-speculation.md` (always on).
- Assistants the user connected keep being served, whatever they do: `docs/rules/assistant-access.md` (for every change in `electron/agentAccess/`).
- See `docs/rules/zero-data-loss.md` (always on). When in doubt, stop and verify with legacy fixtures + backups paths before shipping.

# GITHUB: ASK FIRST (owner rule, 2026-12-03)

**No agent, lead or team member, changes anything on GitHub without the owner's explicit approval for that specific action in the current conversation.**

- Needs approval every time: `git push` (any branch), tags, releases, running or re-running workflows, pull requests, issues, comments, repository settings, secrets, any `gh` command that writes.
- Never: force push, deleting remote branches or tags, rewriting pushed history.
- Allowed without asking: reading (`git fetch`, `git ls-remote`, `gh run list/view`, `gh release list/view`, `gh repo view`).
- An earlier approval does not carry over to the next push. Team members never push; they report to the lead, who asks the owner.

