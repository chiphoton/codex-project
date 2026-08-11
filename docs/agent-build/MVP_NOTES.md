# MVP implementation notes

Status: version 0.1.4 implemented and locally verified, 2026-08-12.

## Included surface

The MVP includes `list`, detailed project/session listing, read-only `doctor`,
`doctor backups`, `add`, `rename`, all five `folder` operations, and
shallow/deep `remove`. Mutations share one preview/transaction path and support
`--dry-run`, long-form `--force`, `--quit`, and `--wait`.

Export/import, deterministic doctor repair, backup recovery, and completion are
deferred. The export v1 schema remains in the package so its future state-shaped
contract can be validated without enabling the command.

## Dependencies

Runtime dependencies remain limited to:

- `commander` 14.0.3 for the command grammar, help, and usage handling.
- `zod` 4.4.3 for validation at the undocumented JSON trust boundary.

Locking, backups, atomic replacement, retry, lifecycle handling, path identity,
and mutation planning use Node.js APIs. Keeping the transaction implementation
local makes each failure boundary injectable and avoids a locking package whose
stale-owner and same-directory semantics differ across platforms.

Development uses TypeScript 7.0.2, Vitest 4.1.10, Biome 2.5.8, and Node 20 type
definitions. Exact versions are locked by `package-lock.json`.

## State and authority

Discovery order is explicit `--codex-home`, non-empty `CODEX_HOME`, then the OS
home's `.codex` directory. There is no `--state-file` option. The hidden registry
is authoritative only inside the global state under `codex-project`; backups are
full state files adjacent to the primary. The permitted
`~/.config/codex-project/` location is reserved for future preferences and
non-authoritative operational metadata, and the MVP writes nothing there.

Version 0.1.1 accepts both observed Desktop relationship encodings: the earlier
string assignment / array order records and the current object assignment /
`{ threadIds }` order records. Current local-selection objects are also
recognized. Domain logic uses normalized project IDs and thread-order arrays,
but read-only commands retain the original state and backup bytes unchanged.

Version 0.1.2 replaces tab-separated human output with labeled blocks whose
layout does not depend on terminal width or tab stops. This applies to project
lists, detailed sessions, folder lists, doctor findings, and backup lists;
versioned `--json` output is unchanged.

Version 0.1.3 adds an automatically detected, low-contrast 256-color palette
and OSC 8 `file://` links for folder paths. Non-TTY output, `TERM=dumb`, and
versioned `--json` output remain escape-free. `NO_COLOR` and `NO_HYPERLINKS`
disable the respective feature; `FORCE_COLOR` and `FORCE_HYPERLINK` explicitly
enable them. IDs are bold blue but not hyperlinks because OSC 8 opens URIs and
OSC 52 changes the clipboard immediately rather than in response to a click.

Version 0.1.4 adopts the public npm name `@chiphoton/codex-project`, keeps the
executable name `codex-project`, refreshes the public README, consolidates
agent-oriented build records under `docs/agent-build/`, and writes local npm
tarballs under `build/` through `npm run package`.

Shallow removal records `priorSidebarPosition` and `wasPinned` in addition to
the required hidden-registry v1 fields. Readers tolerate older v1 entries that
lack these additions. Restore uses that metadata when present.

If a removed project was selected, the MVP deletes `selected-project`. No
observed, documented projectless-selection sentinel exists, so inventing one
would be less conservative. This is the implementation of the contract's
"change selection to projectless" intent.

Deep removal deletes only project registry/order/assignment state, moves child
session IDs into `projectless-thread-ids`, and preserves session index,
workspace metadata, archived/active transcript files, and unknown UI state.
Project-scoped fragments inside `electron-persisted-atom-state` are not pruned
until a stable observed schema is available.

## Stable structured output

All current JSON output uses `schemaVersion: 1`.

`list --json` returns:

```ts
{
  schemaVersion: 1;
  projects: Array<{
    id: string;
    name: string | null;
    status: "visible" | "hidden" | "stale";
    primaryFolder: string | null;
    folderCount: number;
    missingFolders: string[];
    sessionCount: number;
    sessions?: Array<{
      id: string;
      title: string | null;
      localStatus: "active" | "archived" | "missing-local";
      workingDirectory: string | null;
      updatedAt: number | string | null;
      order: number | null;
    }>;
  }>;
}
```

`doctor --json` returns `{ schemaVersion: 1, healthy: boolean, findings: [] }`.
Each finding has stable `code`, `severity`, `message`, and `fixable` fields plus
optional `projectId`, `sessionId`, `path`, or `details` context.

`doctor backups --json` returns
`{ schemaVersion: 1, backups: [{ path, timestamp, size, valid }] }`, newest first.
Only adjacent files matching the CLI timestamp convention are listed, and each
must validate as a full global-state object rather than a project export.

`folder list --json` returns
`{ schemaVersion: 1, project: { id, name, status }, folders: [{ path, primary, exists }] }`.

Exit statuses are:

| Status | Meaning |
| ---: | --- |
| 0 | Success, including dry run and no-op |
| 2 | Command grammar or option usage error |
| 3 | Conflict, ambiguity, required confirmation, or cancellation |
| 4 | Doctor completed and found a warning/error |
| 5 | State read, transaction, platform, or other operational failure |

## Safety and verification boundary

Mutations reject malformed known sections, key/ID mismatch, duplicate stored
IDs, impossible timestamps, and a symlinked primary state file. `--force` can
only initialize absent known containers after preview. An actual change takes a
same-directory lock, re-reads and re-plans, creates one exclusive byte-for-byte
backup, writes and syncs a temporary file, atomically replaces, and validates
the installed state. Failure-injection tests cover every boundary and rollback.

The macOS and Windows lifecycle adapters are covered through synthetic command
fixtures. macOS CI and Windows CI are configured for Node 20 and 22, but a real
Windows Desktop process/state fixture remains a release prerequisite. The MVP
does not yet diagnose the live Desktop process from `doctor`, parse malformed
`session_index.jsonl` rows as findings, or interpret project-scoped private UI
atoms; these are explicit hardening items rather than mutation shortcuts.

There is no automatic backup retention policy. `doctor backups` is read-only;
backup recovery remains deferred.
