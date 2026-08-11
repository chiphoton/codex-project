# Implementation handoff

## Objective

Implement and verify the standalone npm CLI described in
[`CLI_CONTRACT.md`](../CLI_CONTRACT.md), following the phased gates in
[`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md).

## Agreed product decisions

- npm package: `@chiphoton/codex-project`; executable: `codex-project`.
- TypeScript ESM, Node.js 20+, npm distribution.
- Native macOS and Windows v1; CLI execution inside WSL deferred.
- Same Codex data directory only; no transcript bundling.
- Exact ID/name/path selectors; explicit relative paths resolve from cwd.
- All writes require Desktop stopped, with interactive `y/w/n` behavior.
- One atomic transaction and timestamped local-time backup per actual mutation.
- Shallow removal hides and preserves relationships through a namespaced registry.
- Deep removal converts sessions to projectless but never deletes transcripts.
- `audit` is merged into `doctor`.
- Export/import is versioned metadata and relationship state.
- Import defaults to abort on conflict and never silently seizes another
  project's folders or sessions.

## Current handoff status

The agreed MVP through Phase 5 is implemented. Phase 2's transaction harness
and injected failure coverage were completed before any mutation command was
wired. The test suite uses sanitized fixtures and temporary explicit Codex
homes; no live state is read or modified.

See [`MVP_NOTES.md`](MVP_NOTES.md) for dependencies, structured output,
exit codes, safety details, and known limits. Export/import, doctor fix/recover,
real Windows Desktop validation, and release hardening remain future work. Do
not publish until the remaining release gates are checked.
