# Reverse-engineering notes

These notes describe observations used to create the CLI contract. They are not
an official or stable API.

## Official boundary

OpenAI's Projects documentation states that Codex CLI uses its current working
directory as the project for a chat and does not expose the Desktop Projects
view. Desktop local projects can connect to one or more local folders.

- <https://learn.chatgpt.com/docs/projects>
- <https://learn.chatgpt.com/docs/windows/windows-app>

## State loading and writing

Observed Desktop behavior:

- The local project store is in `.codex-global-state.json` under Codex home.
- The Desktop process loads the state into memory during startup.
- No file-watcher behavior was found for reloading external changes.
- A later Desktop write can therefore overwrite an external edit made while the
  app is running.
- Desktop writes through a temporary file/rename path and maintains its own
  `.bak` fallback, but `codex-project` must keep independent timestamped backups.

This is why every external mutation requires Desktop to be fully stopped.

## Project model

Observed local-project records contain `id`, `name`, ordered `rootPaths`,
`createdAt`, and `updatedAt`. The first root is primary. Earlier project IDs were
UUIDs; current Desktop builds can use opaque `local-`-prefixed IDs. IDs are also
the keys in the `local-projects` object and must otherwise be treated as opaque.

Sidebar ordering, pinning, selection, project/session assignment, projectless
sessions, and per-project session order are stored in separate top-level values.
Removing only a project record while leaving assignments creates orphaned
references. The CLI's namespaced hidden registry makes that state intentional
and recoverable.

Two relationship encodings have been observed and must remain readable:

- Earlier state maps a session ID directly to a project ID in
  `thread-project-assignments`, maps a project ID directly to a session-ID array
  in `sidebar-project-thread-orders`, and stores a local selection as a project
  ID string.
- Current state maps a session ID to an object containing `projectKind: "local"`,
  `projectId`, `cwd`, `pendingCoreUpdate`, and sometimes `path`; wraps each
  session-order array in `{ "threadIds": [...] }`; and represents a local
  selection as `{ "type": "local", "projectId": ... }`.

The CLI normalizes those relationships for inspection and mutation decisions
while retaining the caller-owned raw JSON tree. Unknown object fields are not
rewritten or discarded.

## Sessions

Project membership is a relationship in global state. Session data is separate:

- Active rollout files normally live under `sessions/YYYY/MM/DD/`.
- Archived rollout files normally live under `archived_sessions/`.
- `session_index.jsonl` carries session IDs, names, and update times.
- Additional session-scoped Desktop UI values live inside persisted atom state.

A missing local rollout is a warning, not proof that a session is invalid; the
Desktop app may know about session state from another backing source. The CLI
must not delete or rewrite transcripts.

## Native removal behavior

Observed Desktop removal converts assigned sessions to projectless sessions and
removes their project assignments. This corresponds to `remove --deep` in the
custom CLI. Shallow `remove` is a new reversible hide operation implemented by
the tool-owned registry.

## Cross-platform observations

The shared Desktop implementation resolves Codex home from `CODEX_HOME` or
`<user-home>/.codex` on macOS and Windows. Windows Desktop is delivered through
the Microsoft Store and supports local project folders, including WSL shares.

The private JSON schema has only been inspected directly on macOS. Windows
support must therefore be gated by schema validation and exercised on a real
Windows fixture before a stable release. Platform-independent state logic and
platform-specific process/path adapters must remain separate.

## Compatibility posture

- Parse known required fields and preserve unknown fields.
- Fail closed on incompatible types or missing structural keys before mutation.
- Keep tool metadata versioned and namespaced.
- Treat a Desktop update as a compatibility event: add sanitized fixtures and
  tests before expanding accepted schemas.
