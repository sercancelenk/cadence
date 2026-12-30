# The macOS helper, built on Linux for tests

`cadence-agent` (`electron/agentAccess/native/main.swift`) is a macOS program. These files stand in for the two Apple modules
it uses, so that every pull request and release runs its real source against the app's real channel:

- `Darwin.swift`: the C library under the name the helper imports.
- `CryptoKit.swift`: HMAC-SHA256 and AES-256-GCM over OpenSSL. The helper's own self test compares them with fixed values.

`scripts/build-agent-helper-linux.mjs` builds it and `scripts/check-agent-helper.mjs` runs the check (`npm run check:agent-helper`).
Nothing of this is in the app.
