# AI command suggestions for SSH

AI Autocomplete turns a request into command suggestions in the SSH right
sidebar. Enable it in Settings → AI Autocomplete, choose a provider and model,
then generate from a connected SSH session.

## Configuration lifecycle

At launch, RoMix restores the saved provider, authentication method, URL, model,
and account selection. It validates persisted types and provider/authentication
combinations without accessing credentials. Every SSH tab uses the same live
configuration. Settings changes immediately update open panels; other windows
reload saved changes through storage events and when focused. The AI enable
preference is also reloaded between windows.

The sidebar footer shows the active provider and model without field labels,
plus a shortcut to AI Settings. Model display names and API IDs are distinct:
Settings can show `GPT-5.6 Luna` while requests use the catalog's `gpt-5.6-luna`
ID. RoMix passes the selected ID unchanged. Invalid URLs and missing models prevent generation and explain what
to change. Startup does not unlock the vault, test a token, or query a credentialed
model catalog. Those checks happen after Generate, Refresh, or Sign in.

## Configure a provider

For an API-key provider, enter a key and choose Save, or choose Refresh models
to reuse the saved vault key. Ollama Local requires no credential and discovers
models on entry. Custom uses the OpenAI-compatible API contract.

For OpenAI's ChatGPT sign-in, choose that authentication method and complete
Continue with ChatGPT. Use Add account for a separate account or workspace
registration, then choose it in the account picker. Connections with the same
email have distinct connection numbers. Choose Refresh models and select a
model for that connection. Switching accounts clears the model and discards
pending results; it does not read credentials or start model discovery.
ChatGPT tokens can only reach the official OpenAI API URL. Changing the
provider, authentication method, or base URL also clears the selected model.

Existing ChatGPT setups keep working after upgrading. If the older settings
have no account selection, Generate uses the saved active registration and
preserves the selected model. Credential access and any legacy vault migration
still happen only after an explicit action.
Opening Settings can restore the old account selection without clearing its
model. Explicitly switching to another account still clears the model.

Continue with ChatGPT reuses the selected registration and opaque host ID. Cancel,
leaving Settings, or a sign-in timeout cancels the native callback listener and
prevents a late result from replacing vault credentials. Adding an account keeps
the active account usable while the browser is open. Only one browser sign-in
can run at a time. A sign-out during authorization invalidates that attempt, so
its result cannot silently restore the session. The browser displays success
only after identity and permission checks pass.

Sign out attempts remote revocation and clears only the selected connection's
local token record while retaining its registration and other connections.
A failed remote confirmation is shown explicitly;
Manage ChatGPT usage opens ChatGPT's own usage/settings page. A failure saving
registration metadata keeps the session intact and reports an error instead of
silently losing the registration.

Opening Settings never reads the vault or starts credentialed discovery. API
keys and OAuth tokens use the [encrypted application vault](credential-storage.md).
They do not belong in browser persistence or the OS Keychain.

## Generate and paste

Describe the desired command and choose Generate commands. Each suggestion
shows its description and command. Selecting it uses the shared sanitized
terminal paste flow without adding Enter. Multiline suggestions require
bracketed paste to be active and permitted by the existing paste preference;
otherwise no terminal input is sent and an explanation is shown. Copy preserves
the complete suggestion for an editor without sending terminal input. Commands
containing hidden formatting or terminal control characters are rejected before
display; CRLF is normalized to LF so the preview matches the pasted text.
An unavailable terminal displays an error. Disconnected sessions cannot
generate suggestions.

Automatic SSH context contains only the remote login shell's name, operating
system/distribution, and architecture. It excludes username, hostname, current
path, arbitrary environment values, and file contents. The request you type is
also sent to the selected provider. Changing hosts or provider settings
invalidates pending generation and prevents late results entering history.

History retains the request and generated suggestions locally, newest first,
up to 100 entries. Remove individual entries or clear the history from its tab.
Both actions ask for confirmation before deleting saved requests and suggestions;
Cancel or Escape keeps the history unchanged.
Its storage key follows the existing account-scoped UI storage lifecycle; SSH
metadata is not stored in history.

Missing or blank model selections are caught locally before contacting a
provider. Provider rejections show the selected provider/model, returned message
or `detail`, HTTP status, and any supplied error code, parameter, and request ID.
If the provider sends no readable reason, the message says so rather than
guessing why it failed. Plain-text errors are retained; HTML error pages are
identified without displaying their markup. A 400 alone does not establish
that the model or login is invalid.

Provider errors, incomplete output, and timeouts leave loading state and show
an error. Failed requests do not enter suggestion history. ChatGPT inference
uses `store: false` and `stream: true`. It validates completion from the body:
a `response.completed` event or an explicitly completed Responses JSON object.
Missing or mislabeled Content-Type headers do not invalidate a complete SSE body.
Streamed text is retained by output/content index even when the completed response
does not repeat it. Text/item completion snapshots replace their accumulated text
without duplicating it. A response completion event is still required before any
suggestion is shown. Refusals display their reason; completed responses with no
text report output types and the request ID when supplied.
JSON errors returned with HTTP 200 retain their message and request ID;
unexpected replies report HTTP status, media type, and body format without
logging credentials or generated text. Incomplete/failed objects and deltas alone
are rejected. Its `input` is a list of user messages;
the ChatGPT route rejects a plain string with “Input must be a list.” The local
HTTP fixture reproduces that rejection and checks the corrected list payload.
OAuth vault read/refresh/write and
sign-out transactions use an origin-wide Web Lock to avoid reusing rotating
refresh tokens in separate app windows. Native verification must include this
coordination on the packaged app's origin. Partial JSON from an interrupted,
failed, or incomplete stream is not a suggestion.

## Verification

Use the focused gate after AI changes:

```sh
pnpm test:ai
```

This starts the same synthetic HTTP fixture used by Postman on a temporary
loopback port, runs configuration/auth/UI interaction/paste checks against real
HTTP response variants, checks TypeScript, and stops the fixture even on failure.
It needs no credentials, Docker, or published mock. It covers successful SSE,
mislabeled SSE, streamed text omitted from final output, completion snapshots,
refusals, empty output, completed JSON, JSON errors with HTTP 200, incomplete
output, and the reported 400 input-shape rejection. Tests must preserve provider errors
and must not add failed/incomplete results to history.

When changing HTTP transport or response handling, include the Rust transport:

```sh
pnpm test:ai:native
```

Both commands explicitly report that native visual checks and live account access
were **not run**. Passing them does not make the feature fully verified. Avoid
rebuilding Rust or rerunning the unrelated full suite for each spacing change.

The live gate is one small native smoke test after protocol changes:

1. Open the updated app, select an account model, and confirm that its provider
   and model appear in the footer with a padded Generate button.
2. Restart the app and open two SSH tabs. Confirm the saved configuration appears
   in both and that a model change updates both.
3. Generate a harmless request such as “suggest a command to print hello.” Check
   that real suggestions appear, no request is stuck loading, and no command is
   executed automatically. Copy/paste a suggestion without adding Enter.
4. Keep only sanitized protocol evidence for any new failure: HTTP status,
   Content-Type, request ID, response format and terminal event/status. Add that
   shape to the fixture before changing the parser. Never record tokens, prompts,
   SSH output or generated commands from a real session.

The feature is signed off only when both the automated gate and this live gate
pass. Unit/fixture counts alone do not establish completion.

Run the focused checks:

```sh
node node_modules/vitest/vitest.mjs run src/services/aiAutocomplete.test.ts src/services/aiAutocomplete.oauth.test.ts src/components/settings/sections/AIAutocompleteSection.test.tsx src/components/terminal/AIAutocompletePanel.test.tsx src/components/terminal/RightPanel.staleSelection.test.tsx src/stores/aiAutocompleteStore.test.ts src/stores/aiAutocompleteHistoryStore.test.ts src/services/terminalPaste.test.ts src/services/terminalPaste.integration.test.ts
cargo test -p romix --lib commands::openai_oauth::tests
cargo test -p romix --lib ssh::session::tests
node node_modules/typescript/bin/tsc --noEmit
git diff --check
```

For real HTTP against a synthetic dependency, start the local Postman fixture
in a separate terminal. It uses no live credential and publishes no cloud mock:

```sh
postman simulation run postman/simulations/ai-autocomplete/ai-autocomplete.sim.yaml --port auto --no-history --output ndjson
```

Use the `listening` event's OpenAI member address as `ROMIX_AI_MOCK_URL`:

```sh
export ROMIX_AI_MOCK_URL=http://localhost:PORT/openai
node node_modules/vitest/vitest.mjs run tests/aiAutocomplete.http.integration.test.ts
cargo test -p romix --lib commands::http::tests::ai_simulation_uses_native_http_transport -- --ignored
```

The frontend integration keeps the actual AI service, Request serialization,
HTTP wire, and response parsing; only Tauri IPC is adapted to Node fetch. The
Rust probe separately exercises the production reqwest command. These establish
local transport behavior, not live account authorization or native UI behavior.
Unknown fixture operations return 501 rather than pretending to be a full API.

## Completion gates still open

- Verify OAuth revocation, reauthorization, and origin-wide session locking in
  the packaged native app. Local loopback HTTP and concurrency fixtures cover
  the implemented boundaries, but not live account authorization.
- Verify generated command previews and paste behavior, including multiline
  commands, in the native macOS app. A signed debug app bundle now builds at
  `target/debug/bundle/macos/RoMix.app`. Desktop automation can now inventory
  native apps, but opening this exact bundle times out. Selecting by bundle ID
  is ambiguous because several RoMix builds share it. A bundle or live process
  is not proof of UI verification.
- Verify live provider authentication, model discovery, and generation through
  explicit user actions for provider/account combinations beyond the tested one.
  The user confirmed successful live AI command generation on 2026-11-05.
  Synthetic HTTP fixtures do not establish other providers' compatibility or
  account access on their own.
- Complete the implementation checks and requested user-facing verification
  before review. The full suite currently has separate marketplace hash and
  file-permissions owner lookup failures.

Provider contracts checked on 2026-11-05:
[OpenAI models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference),
[OpenAI errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery),
[OpenAI sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in),
[OpenAI accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions),
[Claude models](https://platform.claude.com/docs/en/api/models/list),
[Claude messages](https://platform.claude.com/docs/en/api/messages/create), and
[Ollama chat](https://docs.ollama.com/api/chat).
