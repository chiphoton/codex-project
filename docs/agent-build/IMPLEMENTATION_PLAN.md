# Implementation plan

## Goal

Ship the npm package `@chiphoton/codex-project`, exposing the `codex-project`
executable, and implement [`CLI_CONTRACT.md`](../CLI_CONTRACT.md) without ever
using a live Codex data directory during automated development or tests.

## MVP boundary

The first user-facing MVP includes `list`, read-only `doctor`, `add`, `rename`,
folder management, and shallow/deep `remove`, all behind Desktop lifecycle
guards, dry-run planning, locking, atomic replacement, and backups. Export,
import, doctor repair/recovery, and shell completion remain deferred.

## Implementation status (2026-08-12)

- Phases 1 and 2 are complete with their local acceptance gates.
- Phase 3 is implemented with injected lifecycle tests and macOS/Windows CI;
  real Windows Desktop validation remains release hardening.
- Phase 4's MVP read-only surface (`list`, `doctor`, and `doctor backups`) is
  complete. Export is intentionally deferred with import.
- Phase 5 is complete for the MVP mutation surface.
- Phases 6 and 7 remain future work; nothing has been published.

## Proposed package shape

```text
codex-project-cli/
  package.json
  tsconfig.json
  README.md
  LICENSE
  src/
    cli.ts
    commands/
    domain/
    state/
    platform/
    output/
  test/
    fixtures/
    unit/
    integration/
  docs/
    CLI_CONTRACT.md
    agent-build/
  build/
```

Use ESM, compile to `dist/`, and expose:

```json
{
  "name": "@chiphoton/codex-project",
  "bin": {
    "codex-project": "dist/cli.js"
  }
}
```

Keep runtime dependencies small. A command parser, runtime schema validator, and
well-maintained cross-platform locking primitive are reasonable dependencies;
all state transformation logic should remain ours and be unit-testable.

## Work sequence

### Phase 1: package and domain foundation

Status: complete.

1. Scaffold Node 20+ TypeScript, lint/typecheck, Vitest, and npm `bin` output.
2. Define runtime schemas for known project state, tolerant containers for
   unknown values, export schema v1, hidden registry v1, and doctor findings.
3. Define a normalized in-memory model that retains an untouched raw state tree.
4. Implement selector parsing/resolution and POSIX/Windows path adapters.

Acceptance gate:

- `npm run build`, `npm test`, and `npm run package -- --dry-run` pass.
- Selector/path tests cover duplicate names, relative paths, drive paths, UNC,
  case folding, visible/hidden/stale projects, and ambiguity.

### Phase 2: safe state I/O

Status: complete.

1. Implement state discovery through `--codex-home`, `CODEX_HOME`, or the OS
   user home. Tests use temporary Codex homes; there is no state-file override.
2. Implement read/parse/validate without mutation.
3. Implement state-file lock, backup naming, exclusive backup creation, temporary
   write, flush, atomic replacement, bounded Windows retry, and post-write check.
4. Implement mutation planning so dry run and real execution share one plan.
5. Add crash/failure injection tests for every transaction boundary.

Acceptance gate:

- No failed transaction changes the fixture primary.
- Every successful non-no-op transaction creates exactly one byte-for-byte
  pre-change backup.
- Concurrent writers serialize or one fails cleanly.

### Phase 3: platform lifecycle guards

Status: implemented; real Windows Desktop validation remains pending.

1. macOS adapter: verify the OpenAI Desktop app/process and request graceful
   termination.
2. Windows adapter: verify OpenAI process identity, request normal close, and
   never force-kill.
3. Implement interactive `y/w/n`, `--quit`, `--wait`, non-TTY behavior, periodic
   wait status, cancellation, and test doubles.
4. Add GitHub Actions jobs for macOS and Windows.

Acceptance gate:

- Process lifecycle code is integration-tested with harmless fake processes.
- State backup/write cannot begin until the guard reports stopped.

### Phase 4: read-only commands

Status: MVP subset complete; export deferred.

1. Implement `list`, detailed session listing, `--all`, and JSON output.
2. Implement the doctor finding engine and `doctor backups`.
3. Implement metadata-only export v1 with strict privacy/output behavior.

Acceptance gate:

- Golden tests cover healthy, hidden, stale, missing-folder, contradictory, and
  unknown-schema fixtures.
- Read-only commands never create locks, backups, or state writes unnecessarily.

### Phase 5: focused mutations

Status: complete for the MVP.

1. Implement hidden-registry transformations and restoration.
2. Implement `add`, `rename`, and all `folder` subcommands.
3. Implement shallow/deep `remove`, selection cleanup, pin/order handling, and
   projectless conversion.
4. Test every command through dry-run and real fixture transactions.

Acceptance gate:

- Transformations preserve all unrelated and unknown state.
- Deep removal never deletes a rollout or session-index record.
- Hide/restore round trips restore project/session relationships.

### Phase 6: import and recovery

Status: deferred.

1. Implement import selection, full preflight, conflict graph, and four conflict
   modes.
2. Implement deterministic `doctor fix` actions as individually testable repair
   plans; leave ambiguous findings unresolved unless explicitly chosen.
3. Implement reversible `doctor recover` with full-state validation.

Acceptance gate:

- Import is atomic across all selected projects.
- Conflict modes cannot seize cross-project roots or sessions.
- Recovering A over B creates a valid backup of B, so B can be recovered again.

### Phase 7: release hardening

Status: not started; CI configuration exists, but no release has been made.

1. Test against sanitized state fixtures from supported Desktop versions on both
   macOS and Windows.
2. Document exact exit codes and stable JSON output schemas.
3. Add `--version`, shell completion if justified, changelog, security/privacy
   notes, and an unsupported-schema issue template.
4. Verify install through tarball, `npm exec`, and global npm install.
5. Publish `@chiphoton/codex-project` publicly only after the remaining release
   gates pass.

## Mandatory safety tests

- Desktop-running refusal and every `y/w/n` path.
- Malformed JSON, empty file, incompatible schema, and oversized input.
- Symlinked state path and backup path behavior.
- Same-millisecond backup collision without overwrite.
- Disk-full/write/flush/rename failures.
- Concurrent invocation.
- Cancellation before and after lock acquisition, but before backup/write.
- Windows antivirus-style transient rename errors.
- Import/export hostile values: prototype-like keys, path edge cases, duplicate
  IDs, and enormous scoped UI fragments.
- Recovery candidate is an export rather than a full state backup.

## Resolved MVP decisions

- Exit codes and current JSON schemas are recorded in `MVP_NOTES.md`.
- Runtime dependencies remain Commander and Zod only.
- Backups have no automatic retention/deletion policy.
- Hidden entries record prior sidebar position and pin state when available.
- Removing the selected project clears `selected-project` because no stable
  projectless selection sentinel has been observed.

Real Windows package/process identity validation and private UI atom semantics
remain release-hardening questions.
