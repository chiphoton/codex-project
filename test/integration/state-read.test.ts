import { readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveStateLocation } from "../../src/state/discovery.js";
import { readStateSnapshot, StateReadError } from "../../src/state/read.js";

const temporaryDirectories: string[] = [];

async function makeTemporaryCodexHome(): Promise<string> {
  const directory = await import("node:fs/promises").then(({ mkdtemp }) =>
    mkdtemp(path.join(os.tmpdir(), "codex-project-state-read-")),
  );
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("state snapshot reader", () => {
  it("reads bytes and validated state only from the supplied Codex home", async () => {
    const codexHome = await makeTemporaryCodexHome();
    const fixture = await readFile(
      new URL("../fixtures/global-state.json", import.meta.url),
      "utf8",
    );
    await writeFile(path.join(codexHome, ".codex-global-state.json"), fixture);

    const location = resolveStateLocation({
      codexHome,
      cwd: "/ignored",
      env: { CODEX_HOME: "/must/not/be/read" },
      platform: "posix",
      userHome: "/Users/sanitized",
    });
    const snapshot = await readStateSnapshot(location);

    expect(snapshot.sourceText).toBe(fixture);
    expect(snapshot.catalog.raw).toBe(snapshot.raw);
    expect(snapshot.catalog.projects).toHaveLength(5);
    expect(snapshot.location).toEqual(location);
  });

  it.each([
    ["empty", "   \n", "EMPTY"],
    ["malformed", "{not-json", "MALFORMED_JSON"],
    [
      "invalid known schema",
      '{"local-projects":{"bad":{"id":"bad"}}}',
      "INVALID_SCHEMA",
    ],
  ] as const)("reports %s input without changing it", async (_label, text, code) => {
    const codexHome = await makeTemporaryCodexHome();
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(stateFile, text);
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });

    let caught: unknown;
    try {
      await readStateSnapshot(location);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StateReadError);
    expect((caught as StateReadError).code).toBe(code);
    expect(await readFile(stateFile, "utf8")).toBe(text);
  });

  it("rejects input beyond the configured limit", async () => {
    const codexHome = await makeTemporaryCodexHome();
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(stateFile, '{"padding":"too large"}');
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });

    await expect(readStateSnapshot(location, { maxBytes: 8 })).rejects.toMatchObject({
      code: "TOO_LARGE",
    });
  });
});
