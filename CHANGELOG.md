# Changelog

All notable changes to RoMix are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.1] - 2026-11-10

### Fixed

- Accept Finder drops on the correct SFTP pane on Retina displays, including the SSH sidebar.
- Avoid repeated drag-hover updates that could trigger React errors.
- Allow navigation into local symlinks to directories.
- Report transfer and permission failures instead of silently skipping files or treating failed checks as missing paths.

## [2.0.0] — Stable open-source release

This is the first stable public release of RoMix as an open-source project.
RoMix is distributed as source code: users build it locally for their desktop,
Android, or iOS device. No prebuilt installers, releases, or packages are
published by this repository.

### Added

- Stable public version of RoMix, a local-first SSH and SFTP client for desktop and mobile.
- SSH terminals, SFTP file management, port forwarding, serial connections, FTP and WebDAV.
- Encrypted credential vault, optional sync and team vaults, and connection import and export.
- AI Autocomplete for SSH command suggestions, with OpenAI, Claude, Grok, Ollama and custom OpenAI-compatible providers.
- Reusable shell aliases scoped to selected hosts, themes, plugins, and MCP integration.
