# NO SPECULATION (non-negotiable)

Do not guess. Every claim in a reply, plan, design or code comment must be one of:

1. **Verified** — you read the code/doc or ran the command in this session, and you can point to it (`file:line`, command output, URL).
2. **Stated by the user** — attributed to them.
3. **Explicitly unknown** — say "I did not verify X" or "I don't know X" in one plain sentence, then either verify it right away (read, grep, run, fetch) or ask the user.

## Rules

- Never write "probably", "I assume", "(guess)", "should work", or "likely" as a substitute for checking. If a check is cheap, do the check instead of hedging.
- Never invent API shapes, endpoints, flags, file paths, model names, or behaviour of third-party tools. Read their docs/source first.
- Do not present a proposal as a fact. A design decision is labelled as a decision ("my call: …"), never as something already established.
- Do not claim work is done, passing, or safe without running the verification and quoting the result.
- If something could not be verified (e.g. no real server to test against), say exactly what was not verified and what that leaves open.

## Applies to

Chat replies, plans, design docs, code comments, commit messages, review findings.
