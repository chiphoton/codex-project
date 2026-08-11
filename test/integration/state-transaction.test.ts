import {
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonObject } from "../../src/domain/json.js";
import { resolveStateLocation } from "../../src/state/discovery.js";
import {
  commitStateTransaction,
  previewStateTransaction,
  StateTransactionError,
  type TransactionBoundary,
} from "../../src/state/transaction.js";

const temporaryDirectories: string[] = [];

async function fixtureHome(): Promise<{
  codexHome: string;
  originalText: string;
}> {
  const { mkdtemp } = await import("node:fs/promises");
  const codexHome = await mkdtemp(
    path.join(os.tmpdir(), "codex-project-transaction-"),
  );
  temporaryDirectories.push(codexHome);
  const originalText = await readFile(
    new URL("../fixtures/global-state.json", import.meta.url),
    "utf8",
  );
  await writeFile(
    path.join(codexHome, ".codex-global-state.json"),
    originalText,
  );
  return { codexHome, originalText };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("state transaction", () => {
  it("installs one valid state and keeps one exact pre-change backup", async () => {
    const { codexHome, originalText } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });

    const result = await commitStateTransaction({
      clock: () => new Date(2026, 7, 11, 12, 34, 56, 789),
      location,
      planner: ({ state }) => {
        const nextState = structuredClone(state) as JsonObject;
        const projects = nextState["local-projects"] as JsonObject;
        const project = projects[
          "11111111-1111-4111-8111-111111111111"
        ] as JsonObject;
        project.name = "Renamed Alpha";
        return { nextState, preview: ["Rename Alpha to Renamed Alpha"] };
      },
    });

    expect(result.changed).toBe(true);
    expect(result.preview).toEqual(["Rename Alpha to Renamed Alpha"]);
    expect(path.basename(result.backupPath ?? "")).toBe(
      ".codex-global-state.json.backups-20260811_123456_789.json",
    );
    expect(await readFile(result.backupPath ?? "", "utf8")).toBe(originalText);

    const installed = JSON.parse(
      await readFile(location.stateFile, "utf8"),
    ) as JsonObject;
    const installedProjects = installed["local-projects"] as JsonObject;
    expect(
      (installedProjects[
        "11111111-1111-4111-8111-111111111111"
      ] as JsonObject).name,
    ).toBe("Renamed Alpha");
    expect(installed["future-top-level"]).toEqual(
      JSON.parse(
        '{"__proto__":{"preserved":true},"nested":[1,"two",null]}',
      ),
    );

    expect(
      (await readdir(codexHome)).filter((name) => name.includes(".backups-")),
    ).toHaveLength(1);
  });

  const failureBoundaries = [
    "after-lock",
    "after-read",
    "after-plan",
    "before-backup",
    "after-backup",
    "before-temp-write",
    "after-temp-write",
    "before-temp-sync",
    "after-temp-sync",
    "before-replace",
    "after-replace",
    "before-post-validate",
    "after-post-validate",
  ] as const;

  it.each(failureBoundaries)(
    "restores the exact primary and cleans artifacts when %s fails",
    async (failureBoundary) => {
      const { codexHome, originalText } = await fixtureHome();
      const location = resolveStateLocation({
        codexHome,
        platform: "posix",
        userHome: "/Users/sanitized",
      });

      await expect(
        commitStateTransaction({
          hook: (boundary) => {
            if (boundary === (failureBoundary as TransactionBoundary)) {
              throw new Error(`injected failure: ${failureBoundary}`);
            }
          },
          location,
          planner: ({ state }) => {
            const nextState = structuredClone(state) as JsonObject;
            nextState["injected-change"] = failureBoundary;
            return { nextState, preview: ["Injected change"] };
          },
        }),
      ).rejects.toThrow(`injected failure: ${failureBoundary}`);

      expect(await readFile(location.stateFile, "utf8")).toBe(originalText);
      expect(
        (await readdir(codexHome)).filter(
          (name) =>
            name.includes(".backups-") ||
            name.includes(".tmp") ||
            name.endsWith(".lock"),
        ),
      ).toEqual([]);
    },
  );

  it("previews the real plan without a lock, backup, or write", async () => {
    const { codexHome, originalText } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });

    const result = await previewStateTransaction({
      location,
      planner: ({ state }) => {
        const nextState = structuredClone(state) as JsonObject;
        nextState["preview-only"] = true;
        return { nextState, preview: ["Set preview-only"] };
      },
    });

    expect(result).toEqual({
      changed: true,
      initializedSections: [],
      preview: ["Set preview-only"],
    });
    expect(await readFile(location.stateFile, "utf8")).toBe(originalText);
    expect(await readdir(codexHome)).toEqual([".codex-global-state.json"]);
  });

  it("performs no backup or rewrite for a no-op", async () => {
    const { codexHome, originalText } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });

    const result = await commitStateTransaction({
      location,
      planner: ({ state }) => ({ nextState: state, preview: ["No changes"] }),
    });

    expect(result.changed).toBe(false);
    expect(result.backupPath).toBeUndefined();
    expect(await readFile(location.stateFile, "utf8")).toBe(originalText);
    expect(await readdir(codexHome)).toEqual([".codex-global-state.json"]);
  });

  it("requires long-form force semantics to initialize missing containers", async () => {
    const { codexHome } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });
    await writeFile(location.stateFile, '{"future":{"preserved":true}}\n');
    const planner = ({ state }: { state: JsonObject }) => ({
      nextState: state,
      preview: ["Initialize known state containers"],
    });

    await expect(
      commitStateTransaction({ location, planner }),
    ).rejects.toBeInstanceOf(StateTransactionError);
    expect(await readFile(location.stateFile, "utf8")).toBe(
      '{"future":{"preserved":true}}\n',
    );

    const result = await commitStateTransaction({
      force: true,
      location,
      planner,
    });
    expect(result.changed).toBe(true);
    expect(result.initializedSections).toEqual([
      "local-projects",
      "pinned-project-ids",
      "project-order",
      "projectless-thread-ids",
      "sidebar-project-thread-orders",
      "thread-project-assignments",
    ]);
    const installed = JSON.parse(
      await readFile(location.stateFile, "utf8"),
    ) as JsonObject;
    expect(installed.future).toEqual({ preserved: true });
  });

  it("never overwrites a same-millisecond backup", async () => {
    const { codexHome } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });
    const firstBackup = `${location.stateFile}.backups-20260811_123456_789.json`;
    await writeFile(firstBackup, "existing backup");

    const result = await commitStateTransaction({
      clock: () => new Date(2026, 7, 11, 12, 34, 56, 789),
      location,
      planner: ({ state }) => {
        const nextState = structuredClone(state) as JsonObject;
        nextState.collision = true;
        return { nextState, preview: ["Collision test"] };
      },
    });

    expect(await readFile(firstBackup, "utf8")).toBe("existing backup");
    expect(path.basename(result.backupPath ?? "")).toBe(
      ".codex-global-state.json.backups-20260811_123456_790.json",
    );
  });

  it("serializes concurrent writers against the locked snapshot", async () => {
    const { codexHome } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });
    let releaseFirst: (() => void) | undefined;
    const firstMayFinish = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let signalFirstRead: (() => void) | undefined;
    const firstHasRead = new Promise<void>((resolve) => {
      signalFirstRead = resolve;
    });
    const increment = ({ state }: { state: JsonObject }) => {
      const nextState = structuredClone(state) as JsonObject;
      const current = nextState["concurrent-counter"];
      nextState["concurrent-counter"] =
        typeof current === "number" ? current + 1 : 1;
      return { nextState, preview: ["Increment"] };
    };

    const first = commitStateTransaction({
      hook: async (boundary) => {
        if (boundary === "after-read") {
          signalFirstRead?.();
          await firstMayFinish;
        }
      },
      location,
      planner: increment,
    });
    await firstHasRead;
    const second = commitStateTransaction({ location, planner: increment });
    releaseFirst?.();
    await Promise.all([first, second]);

    const installed = JSON.parse(
      await readFile(location.stateFile, "utf8"),
    ) as JsonObject;
    expect(installed["concurrent-counter"]).toBe(2);
    expect(
      (await readdir(codexHome)).filter((name) => name.includes(".backups-")),
    ).toHaveLength(2);
  });

  it("refuses to mutate through a symbolic-link state path", async () => {
    const { codexHome } = await fixtureHome();
    const realState = path.join(codexHome, ".codex-global-state.json");
    const linkedHome = path.join(codexHome, "linked-home");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(linkedHome));
    await symlink(realState, path.join(linkedHome, ".codex-global-state.json"));
    const location = resolveStateLocation({
      codexHome: linkedHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });

    await expect(
      commitStateTransaction({
        location,
        planner: ({ state }) => ({ nextState: state, preview: [] }),
      }),
    ).rejects.toMatchObject({ code: "SYMLINK_STATE" });
  });

  it("refuses semantically unsafe project key and ID state before backup", async () => {
    const { codexHome } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });
    const unsafe = `${JSON.stringify({
      "local-projects": {
        "wrong-key": {
          createdAt: 1,
          id: "11111111-1111-4111-8111-111111111111",
          name: "Unsafe",
          rootPaths: ["/example"],
          updatedAt: 2,
        },
      },
      "pinned-project-ids": [],
      "project-order": [],
      "projectless-thread-ids": [],
      "sidebar-project-thread-orders": {},
      "thread-project-assignments": {},
    })}\n`;
    await writeFile(location.stateFile, unsafe);

    await expect(
      commitStateTransaction({
        location,
        planner: ({ state }) => {
          const nextState = structuredClone(state) as JsonObject;
          nextState.change = true;
          return { nextState, preview: ["Unsafe change"] };
        },
      }),
    ).rejects.toMatchObject({ code: "UNSAFE_STATE" });
    expect(await readFile(location.stateFile, "utf8")).toBe(unsafe);
    expect(await readdir(codexHome)).toEqual([".codex-global-state.json"]);
  });

  it("reclaims a lock owned by a dead process on the same host", async () => {
    const { codexHome } = await fixtureHome();
    const location = resolveStateLocation({
      codexHome,
      platform: "posix",
      userHome: "/Users/sanitized",
    });
    const lockDirectory = `${location.stateFile}.codex-project.lock`;
    await mkdir(lockDirectory);
    await writeFile(
      path.join(lockDirectory, "owner.json"),
      `${JSON.stringify({ hostname: os.hostname(), pid: 2_147_483_647 })}\n`,
    );

    await expect(
      commitStateTransaction({
        location,
        lockRetryMs: 1,
        lockTimeoutMs: 100,
        planner: ({ state }) => {
          const nextState = structuredClone(state) as JsonObject;
          nextState["reclaimed-lock"] = true;
          return { nextState, preview: ["Reclaim dead lock"] };
        },
      }),
    ).resolves.toMatchObject({ changed: true });
    expect((await readdir(codexHome)).some((name) => name.endsWith(".lock"))).toBe(
      false,
    );
  });
});
