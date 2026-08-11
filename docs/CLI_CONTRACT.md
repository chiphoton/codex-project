# CLI contract

Status: accepted design handoff, updated 2026-08-12.

## 1. Product boundary

`codex-project` manages the private JSON state used for local projects in the
ChatGPT/Codex Desktop sidebar. It is not an extension of the official `codex`
CLI, and it does not manage ChatGPT cloud projects.

The public npm package is `@chiphoton/codex-project`; it exposes the
`codex-project` executable.

The export format preserves project/sidebar relationships in the same Codex
data directory. Session transcripts remain in Codex's own session storage and
are never embedded, moved, or deleted by this tool.

Supported runtime and platforms:

- Node.js 20 or newer.
- Native macOS.
- Native Windows, including Windows and UNC project paths.
- Running the CLI itself inside WSL is deferred. Windows projects whose stored
  roots use `\\\\wsl$` paths must still be understood by native Windows.

## 2. State discovery

The default Codex home is resolved in this order:

1. Explicit `--codex-home <path>`.
2. Non-empty `CODEX_HOME`.
3. `<OS user home>/.codex`.

The state file is always `<codex-home>/.codex-global-state.json`. There is no
`--state-file` override; diagnosis and automated tests supply a temporary
`--codex-home` instead.

Tool configuration and non-authoritative operational metadata may be stored in
`~/.config/codex-project/`. Hidden project records remain in the Codex global
state, backups remain beside the Codex state file, and the configuration
directory must never contain transcripts or a copied global state.

Automated tests must use temporary fixture directories. They must never read or
write the user's live state implicitly.

## 3. Relevant Desktop state

Known top-level keys include:

- `local-projects`: object keyed by project ID.
- `project-order`: visible sidebar project IDs.
- `selected-project`: selected local project or another Desktop selection.
- `pinned-project-ids`: pinned project IDs.
- `thread-project-assignments`: session ID to project assignment.
- `projectless-thread-ids`: sessions without a project.
- `sidebar-project-thread-orders`: per-project session ordering.
- `thread-workspace-root-hints`, `thread-writable-roots`, and
  `thread-projectless-output-directories`: related per-session state.
- `electron-persisted-atom-state`: UI state, including project- and
  session-scoped entries.

A local project record has this observed shape:

```ts
type LocalProject = {
  id: string;
  name: string;
  rootPaths: string[]; // rootPaths[0] is primary
  createdAt: number;   // Unix epoch milliseconds
  updatedAt: number;   // Unix epoch milliseconds
};
```

The object key must equal `project.id`. Unknown top-level and nested keys must
be preserved byte-semantically where practical and value-semantically always.

## 4. Tool-owned hidden registry

A shallow removal intentionally hides a project without discarding its session
relationships. The removed project record is retained in a namespaced section
of the same global state file:

```json
{
  "codex-project": {
    "schemaVersion": 1,
    "hiddenProjects": {
      "<project-id>": {
        "project": {},
        "hiddenAt": 0
      }
    }
  }
}
```

The implementation may add versioned fields needed to restore prior order and
pinning, but it must tolerate older registry entries that contain only
`project` and `hiddenAt`. Desktop-private keys must not be repurposed for tool
metadata.

An assignment to a project in this hidden registry is intentional, not stale.
An assignment whose ID exists in neither `local-projects` nor `hiddenProjects`
is stale.

## 5. Project selectors

Every command accepting `<project>` uses one resolver:

1. Exact project ID. Compare UUID spellings case-insensitively; compare other
   opaque ID formats exactly.
2. Exact project name, only when unique.
3. Exact normalized absolute root path, only when associated with one project.
4. Otherwise fail without mutation and show matching names and IDs.

No fuzzy matching is allowed for mutations.

Selector parsing distinguishes names from paths:

- A bare token such as `foo` is a name or ID.
- `./foo`, `../foo`, `~/foo`, absolute paths, and tokens containing a path
  separator are paths.
- Relative paths resolve against the CLI process working directory and are
  normalized to absolute paths.
- Windows comparisons are case-insensitive and understand drive, UNC, `/`, and
  `\\` forms.

Multiple selectors are allowed where the command grammar shows `...`. Resolve
the complete set before performing a mutation and de-duplicate by project ID.

Stale synthetic projects may be selected by exact ID only for `list` and
`doctor`. Ordinary mutations and export/import selection reject stale targets;
an explicit `doctor fix` action is the only place stale state may be repaired.

## 6. Desktop-running guard

Read-only commands may run while Desktop is open. Every write operation must
confirm Desktop is fully stopped before taking its backup or lock-protected
write snapshot.

Interactive prompt:

```text
Codex Desktop is running: [y] quit now, [w] wait for you to close it, [n] cancel:
```

- `y`: request a graceful quit, verify all relevant processes exited, proceed.
- `w`: wait indefinitely, report periodic status, and allow safe `Ctrl-C`.
- `n`, Enter, EOF, or `Ctrl-C`: cancel with no backup and no mutation.
- `--quit`: non-interactive equivalent of `y`.
- `--wait`: non-interactive equivalent of `w`.
- Non-interactive execution without `--quit` or `--wait` fails if Desktop is
  running.
- There is no unsafe force-online bypass.

On Windows, request a normal close only. If a verified OpenAI Desktop process
cannot be closed gracefully, offer wait/cancel; never force-kill it.

## 7. Mutation transaction

One mutating command invocation is one transaction, including commands that
affect multiple projects.

Required order:

1. Resolve paths, selectors, and requested operation.
2. Validate input and preview the full change.
3. Satisfy the Desktop-running guard.
4. Acquire an inter-process lock scoped to the state file.
5. Re-read the primary state and validate the recognized schema.
6. Recompute or verify the requested mutation against that locked snapshot.
7. If the result is a no-op, exit without a backup or write.
8. Copy the unmodified primary to a new backup.
9. Write complete JSON to a same-directory temporary file, flush it, and
   atomically replace the primary. Retry only known transient Windows rename
   errors within a small bounded interval.
10. Re-read and validate the installed state before reporting success.

Backup naming uses local time:

```text
<filename>.backups-YYYYMMDD_HHmmss_SSS.json
```

Example:

```text
.codex-global-state.json.backups-20260811_204212_347.json
```

A backup is never overwritten. Failed validation and dry runs create no backup.
The implementation must preserve the original state if a temporary write or
rename fails.

Every mutating command supports `--dry-run`.

Mutations fail closed when known state sections are malformed. Long-form
`--force` may initialize missing known state containers after they are shown in
the preview, but it never overrides malformed values, unsupported registry
versions, Desktop lifecycle protection, locking, backup creation, atomic
replacement, or post-write validation. `-f` remains reserved for `--file`.

## 8. Commands

### 8.1 `list`

```text
codex-project list
codex-project list --all
codex-project list <project>...
```

Bare `list` shows visible projects with at least:

- status
- name
- full ID
- primary folder
- folder count
- session count

`--all` also shows:

- `hidden`: tool-hidden projects.
- `stale`: synthetic rows inferred from assignments to absent project IDs.
- `missing-folder`: visible or hidden projects with absent roots.

`list <project>...` shows project details followed by sessions with title,
session ID, active/archived/missing-local status, working directory, and update
time. `--json` returns stable machine-readable output.

### 8.2 `add`

```text
codex-project add <folder> [folder...] [-n|--name <name>]
```

- Resolve and normalize every path to an existing directory.
- The first folder is primary.
- Default name is the primary folder basename.
- A canonical folder may not belong to two visible or hidden projects.
- If the folder set identifies a hidden project, restore its original ID and
  session relationships instead of creating a new project.
- `--name` may rename a restored project.
- A new project gets a generated UUID and is placed first in sidebar order.
- Preserve the normalized absolute folder spelling selected by the user,
  including a symlink path. Use the current filesystem-resolved identity only
  for duplicate ownership checks; if later symlink retargeting creates a
  collision, `doctor` reports it.

### 8.3 `rename`

```text
codex-project rename <project> <new-name>
```

- Works for visible and hidden projects.
- Reject empty or whitespace-only names.
- Change only `name` and `updatedAt` in the project record.
- Never change root paths or session assignments.
- Duplicate names are allowed with a warning because name selection then
  becomes ambiguous.

### 8.4 `folder`

```text
codex-project folder list <project>
codex-project folder add <project> <folder>...
codex-project folder remove <project> <folder>...
codex-project folder replace <project> <old-folder> <new-folder>
codex-project folder primary <project> <folder>
```

- Works for visible and hidden projects.
- `add` and `replace` require existing directories.
- Exact registered roots may not overlap other visible or hidden projects.
- `rootPaths[0]` is primary; `primary` moves an existing root to index zero.
- Removing the primary promotes the next root.
- Removing the final root is rejected; remove the project instead.
- Existing child sessions remain assigned.
- Historical session working directories are not rewritten automatically.
- Mutations update `updatedAt`.

### 8.5 `remove`

```text
codex-project remove <project>...
codex-project remove --selected
codex-project remove -a|--all
codex-project remove --deep <project>...
codex-project remove --deep --selected
codex-project remove --deep --all
```

- No selector is an error. Persisted Desktop selection is used only with
  explicit `--selected`.
- Default removal moves each project into the hidden registry, removes its
  visible sidebar entry, and preserves project/session relationships and order.
- `--deep` removes visible or hidden project state and converts child sessions
  to projectless sessions.
- Session transcripts are never deleted.
- `--all` targets all visible projects. With `--deep`, it also clears hidden
  project records.
- Deep removal and every `--all` operation require confirmation; `--yes` is
  available for deliberate automation.
- Removing the selected project clears `selected-project`, representing no
  selected local project without inventing an undocumented sentinel.

### 8.6 `doctor`

The former top-level `audit` idea is folded into `doctor`.

```text
codex-project doctor [project...]
codex-project doctor --verbose
codex-project doctor --json
codex-project doctor fix [project...]
codex-project doctor backups
codex-project doctor recover [backup.json]
```

Bare `doctor` is read-only and checks:

- Codex home and state discovery.
- JSON readability and recognized schema.
- permissions, lock state, Desktop process, and atomic-write readiness.
- backup validity.
- project key/ID invariants and registry validity.
- order, selected, and pinned references.
- duplicate/missing roots.
- valid, hidden, stale, and contradictory session assignments.
- session order, index, transcript-reference, and scoped UI-state consistency.

Project selectors limit semantic reporting while global structural checks still
run. `--json` has stable finding codes and severities.

`doctor fix` previews and repairs only deterministic structural issues. Any
repair creates a normal transaction backup. Ambiguous cases such as stale
assignments or missing folders require an explicit per-finding choice and must
not be silently guessed.

Recovery contract:

- `backups` lists timestamp, size, validity, and path.
- Bare `recover` chooses the newest valid CLI timestamped backup.
- An explicit path must contain a full global-state object, not a project export.
- Validate and preview it before mutation.
- Back up current state before installing the selected backup, making recovery
  reversible.
- Retain the selected backup after recovery.
- `--yes` skips confirmation only; it never skips validation or Desktop safety.

### 8.7 `export`

```text
codex-project export [project...] [-f|--file <path>]
```

- No selector exports all visible and hidden projects.
- Multiple selectors export their de-duplicated union.
- Stale synthetic projects are excluded with a warning.
- Default path is
  `./codex-project-export-YYYYMMDD_HHmmss_SSS.json` in local time.
- `--file -` writes JSON to stdout.
- Use pretty JSON and owner-only permissions where supported.
- Export is read-only and may run while Desktop is open.

Top-level format:

```json
{
  "format": "codex-project-export",
  "schemaVersion": 1,
  "createdAt": "ISO-8601 timestamp",
  "projects": []
}
```

Each project contains the original project record, visibility, sidebar position,
pin state, session assignments/order, session index metadata, relevant workspace
roots/writable roots/output directories, and scoped UI-state fragments. It may
record whether a project was selected for information, but import must not
unexpectedly change the current Desktop selection. Transcript bodies are not
included.

The per-project payload mirrors the relevant Desktop state keys rather than
inventing a second semantic session model. This prioritizes faithful,
value-preserving round trips; the versioned outer envelope remains the stable
tool format.

### 8.8 `import`

```text
codex-project import [project...] -f|--file <path>
```

- `--file` is required; `--file -` reads stdin.
- Selectors resolve inside the export. No selector imports all projects.
- Validate the complete export and all selected fragments before writing.
- One import is one atomic transaction and one backup.
- An identical visible project is a no-op.
- A matching hidden project ID is restored.
- Duplicate names are allowed.
- Missing roots or local transcript files warn but do not block relationship
  restoration in the same data directory.
- No silent overwrite.

Conflict modes:

```text
--on-conflict abort    # default
--on-conflict skip
--on-conflict replace
--on-conflict prompt
```

- `abort`: report all conflicts and write nothing.
- `skip`: skip the entire conflicting project and all its fragments, then import
  the remaining projects in one transaction.
- `replace`: overwrite only a current project with the same project ID, including
  same-project session state.
- `replace` may not seize a root or session owned by a different project ID.
- `prompt`: choose among eligible actions interactively; reject in non-TTY use.

## 9. Output and safety conventions

- Human output goes to stdout; warnings/errors go to stderr.
- Structured modes emit JSON only on stdout.
- Interactive human output may use ANSI color and OSC 8 folder hyperlinks.
  Non-interactive output, dumb terminals, and structured modes must not emit
  terminal control sequences.
- Human-output values must be sanitized before they are embedded in terminal
  styling or hyperlink sequences.
- Never print transcript content.
- Never log the full global state or exported scoped UI values at normal or
  verbose levels.
- Confirmation previews identify projects by both name and full ID.
- Unknown schema changes are fatal for mutations and explicit doctor findings
  for reads.
- Exit status `2` is a usage error, `3` is a conflict/cancellation, `4` is an
  unhealthy doctor result, and `5` is an operational failure. Success is `0`.
