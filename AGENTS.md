# Project Agent Guide

RoMix is a Tauri desktop SSH/SFTP client with a React/TypeScript frontend and
Rust native commands. Use this file as the project-local agent reference.

## Documentation

- [Project documentation](docs/)
- [Terminal scrollback and selection](docs/terminal-scrollback.md)
- [AI Autocomplete](docs/ai-autocomplete.md)
- [Credential storage](docs/credential-storage.md) — read before changing host or AI secrets.
- Read the relevant document in `docs/` before changing the subsystem it
  describes. Keep new durable project guidance in `docs/` and link it here.

## Repository navigation

- If `graphify-out/graph.json` exists, run `graphify query "<question>"` for
  focused codebase questions before broad source searches.
- Use `graphify path "<A>" "<B>"` for relationships and
  `graphify explain "<concept>"` for focused concepts.
- After modifying source code, run `graphify update .` to keep the graph current.

## Implementation rules

- Reuse existing helpers and patterns before adding a new abstraction.
- Keep behavior, tests, and user-facing documentation together when changing a
  command, setting, provider, or public contract.
- Preserve existing unrelated work in the working tree.
- Do not commit, push, or open a pull request unless the user explicitly asks.
- Run focused checks for the changed area before reporting completion.
- After using Docker for debugging or testing, remove the containers, images,
  volumes, networks, and build cache created or pulled for that work before
  reporting completion. Verify cleanup with `docker system df`; preserve
  unrelated resources unless the user explicitly requests a full purge.

## Credential access boundary

- **Settings entry is keychain-silent.** Mounting a settings screen, changing
  its initial tab, or restoring persisted UI state must not read an OS keychain
  secret or invoke credentialed model discovery.
- Store host passwords, private keys, passphrases, AI API keys, and OAuth token
  records in the encrypted application vault (`secrets.enc`) through
  `storeSecret`/`getSecret`; do not use the macOS Keychain for feature
  credentials.
- Read or write vault secrets only after an explicit user action such as Save,
  Refresh, Sign in, or Generate. If the vault is locked, show the existing
  vault-unlock path rather than falling back to an OS keychain prompt.
- Do not put secrets in `local_store.json`; it is a non-secret local metadata
  store, not an encrypted credential store.
- Every new credentialed settings flow requires a regression test proving that
  initialization does not call the vault secret getter.

## AI Autocomplete invariants

- Custom uses the OpenAI-compatible API contract.
- SSH prompt context is limited to shell, operating system/distribution, and
  architecture; exclude username, hostname, current path, environment values,
  and file contents.
- Credentials belong in the encrypted application vault, not persisted
  frontend state or OS Keychain entries.
- Provider/model failures must leave loading state and display a visible error.
- Review is deferred until implementation and user-facing verification are
  complete when the user requests that sequencing.
