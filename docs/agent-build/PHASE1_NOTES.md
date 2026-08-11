# Phase 1 implementation notes

## Dependency choices

Runtime dependencies are deliberately limited to:

- `commander` 14: Node 20-compatible command parsing, usage errors, help, and
  version output. Centralizing parsing here avoids each future command inventing
  different option behavior.
- `zod` 4: runtime validation for undocumented Desktop state and the versioned
  tool-owned formats. Static TypeScript types alone cannot establish that JSON
  read from disk is safe to interpret.

Development-only dependencies are TypeScript, Vitest, Biome, and Node 20 type
definitions. Biome supplies linting without adding the larger ESLint parser and
plugin graph.

## Foundation boundaries

The Phase 1 catalog holds the exact caller-owned raw JSON object while building
separate normalized references for visible, hidden, and stale projects. It does
not expose any state-file discovery or I/O. Unknown JSON keys remain valid and
the fixtures include a literal `__proto__` key to guard value preservation.

Path normalization is lexical and platform-specific. POSIX comparisons remain
case-sensitive; native-Windows drive, UNC, and `\\wsl$` comparisons normalize
slash forms and case-fold. No filesystem lookup or symlink resolution occurs in
Phase 1.

## Decisions resolved for the MVP

1. `--codex-home` is the only state-location override; `--state-file` is not
   supported.
2. The current state schema treats known top-level sections as optional so an
   empty/older state can still be inspected. Before writes, supported Desktop
   use a fail-closed baseline. Long-form `--force` may create missing known
   containers but cannot bypass malformed state or any transaction safeguard.
3. Stale IDs resolve only for `list` and `doctor`; mutations and export/import
   reject them unless an explicit future doctor repair owns the action.
4. UUID selector matching is case-insensitive while stored spelling is
   preserved. Later opaque project ID formats compare exactly.
5. User-selected normalized path spelling is stored. Filesystem-resolved
   identity is used only for ownership collision checks.
6. Export v1 uses state-shaped relationship fields for faithful round trips.

Tool preferences may live under `~/.config/codex-project/`, but authoritative
hidden state remains in the Codex global state and backups remain adjacent to
that file.
