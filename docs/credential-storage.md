# Credential storage

RoMix stores feature credentials in its encrypted application vault, not in
the macOS Keychain.

## Storage rules

- Host passwords, identity passwords, private keys, and passphrases live in
  `secrets.enc`, encrypted with the vault key.
- AI provider API keys and OpenAI OAuth token records use the same vault through
  the frontend `storeSecret`/`getSecret` helpers.
- Legacy AI entries previously written to macOS Keychain are not read by the
  app; enter the API key again or sign in again to create the vault entry.
- `local_store.json` is only for non-secret local metadata. Never put API keys,
  OAuth tokens, passwords, or private keys there.
- Settings initialization stays vault-silent. Explicit Save, Refresh, Sign in,
  and Generate actions may access the vault and should surface the normal vault
  unlock/error flow when it is locked.
- Do not add new feature credential reads or writes through macOS Keychain.

## OAuth registration metadata

The opaque OpenAI host ID (`ai:openai:host-id`) and registration list
(`ai:openai:registrations`) live in the native local metadata store through
`local_kv_*`. The list stores the active client ID, verified public account
identity, and session status/version; it never contains access, refresh, or ID
tokens. The old single `ai:openai:registration` entry is read for compatibility.
Listing or selecting accounts never reads the vault. The host ID
is saved before opening the browser. The issued client ID is saved before token
exchange, so an expired code does not create a new registration on retry.

OAuth sign-out retains this metadata and attempts remote revocation before
clearing the selected token record from the vault. Each sign-out advances the
session version, preventing a pending browser authorization from restoring it.
Vault read/refresh/write transactions use an origin-wide Web Lock; the browser
wait runs outside it so another active connection remains usable. Native
registration and local metadata writes serialize their read-modify-write steps.
Resetting the RoMix account clears the registrations through `ACCOUNT_CACHE_KEYS`.

## Secret key naming

- `password:<connection-id>` — connection password
- `identity:<identity-id>:password` — identity password
- `key:<key-id>:private` — private key material
- `key:<key-id>:passphrase` — private-key passphrase
- `ai:credential:<provider-id>` — AI provider API key
- `ai:oauth:openai:<client-id>` — serialized OAuth record for one registration

The legacy `ai:oauth:openai` vault entry is migrated only during an explicit
credential action. Migration preserves an existing newer per-client record and
retires the legacy key after the credential and registration are saved.

Keep the credential owner in the key name and access values through the vault
service instead of reading `secrets.enc` directly.
