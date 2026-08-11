# MVP testing seams

The MVP acceptance tests exercise behavior through four agreed public seams:

1. **CLI process** — argument parsing, stdout/stderr separation, exit status,
   prompts, and fixture-home behavior.
2. **State transaction API** — read, validate, plan, lock, backup, atomic
   replacement, post-write validation, concurrency, and injected filesystem
   failures against temporary real files.
3. **Desktop lifecycle adapter** — stopped/running decisions, graceful-quit and
   wait behavior through an injected platform boundary; no real Desktop process
   is controlled in automated tests.
4. **Mutation planner** — observable next-state and preview results from a raw
   fixture state, including preservation of unrelated and unknown values.

Tests do not mock internal modules or inspect a live Codex directory.
