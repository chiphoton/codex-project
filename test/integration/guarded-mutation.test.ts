import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonObject } from "../../src/domain/json.js";
import type { DesktopLifecycle } from "../../src/platform/desktop-guard.js";
import { resolveStateLocation } from "../../src/state/discovery.js";
import { executeGuardedMutation } from "../../src/state/mutation-runner.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("guarded mutation", () => {
  it("does not lock, back up, or write before Desktop is stopped", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-guarded-"),
    );
    temporaryDirectories.push(codexHome);
    const original = await readFile(
      new URL("../fixtures/global-state.json", import.meta.url),
      "utf8",
    );
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(stateFile, original);
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => [{ name: "Codex", pid: 42 }],
      requestGracefulQuit: async () => undefined,
    };

    await expect(
      executeGuardedMutation({
        guard: { interactive: false, lifecycle },
        location: resolveStateLocation({
          codexHome,
          platform: "posix",
          userHome: "/Users/sanitized",
        }),
        planner: ({ state }) => {
          const nextState = structuredClone(state) as JsonObject;
          nextState.blocked = true;
          return { nextState, preview: ["Blocked change"] };
        },
      }),
    ).rejects.toMatchObject({ code: "RUNNING" });

    expect(await readFile(stateFile, "utf8")).toBe(original);
    expect(await readdir(codexHome)).toEqual([".codex-global-state.json"]);
  });
});
