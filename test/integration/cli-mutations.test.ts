import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/command.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("mutation CLI", () => {
  it("adds a project through preview, Desktop guard, and one atomic transaction", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-mutation-"),
    );
    temporaryDirectories.push(codexHome);
    const projectRoot = path.join(codexHome, "new-project");
    await mkdir(projectRoot);
    const original = `${JSON.stringify(
      {
        "local-projects": {},
        "pinned-project-ids": [],
        "project-order": [],
        "projectless-thread-ids": [],
        "sidebar-project-thread-orders": {},
        "thread-project-assignments": {},
        unknown: { preserved: true },
      },
      null,
      2,
    )}\n`;
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(stateFile, original);
    let stdout = "";
    let stderr = "";

    const exitCode = await runCli(
      [
        "--codex-home",
        codexHome,
        "add",
        projectRoot,
        "--name",
        "New Project",
      ],
      {
        cwd: codexHome,
        env: {},
        interactive: false,
        lifecycle: {
          listRunning: async () => [],
          requestGracefulQuit: async () => undefined,
        },
        now: () => new Date(2026, 7, 11, 12, 34, 56, 789),
        platform: "darwin",
        stderr: (text: string) => {
          stderr += text;
        },
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
        uuid: () => "77777777-7777-4777-8777-777777777777",
      },
    );

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain(
      "Add New Project (77777777-7777-4777-8777-777777777777)",
    );
    const installed = JSON.parse(await readFile(stateFile, "utf8")) as {
      "local-projects": Record<string, { name: string; rootPaths: string[] }>;
      unknown: unknown;
    };
    expect(
      installed["local-projects"][
        "77777777-7777-4777-8777-777777777777"
      ],
    ).toMatchObject({ name: "New Project", rootPaths: [projectRoot] });
    expect(installed.unknown).toEqual({ preserved: true });
    const backups = (await readdir(codexHome)).filter((name) =>
      name.includes(".backups-"),
    );
    expect(backups).toEqual([
      ".codex-global-state.json.backups-20260811_123456_789.json",
    ]);
    expect(await readFile(path.join(codexHome, backups[0] ?? ""), "utf8")).toBe(
      original,
    );
  });

  it("dry-runs without consulting Desktop or creating transaction artifacts", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-mutation-"),
    );
    temporaryDirectories.push(codexHome);
    const projectRoot = path.join(codexHome, "dry-project");
    await mkdir(projectRoot);
    const original =
      '{"local-projects":{},"pinned-project-ids":[],"project-order":[],"projectless-thread-ids":[],"sidebar-project-thread-orders":{},"thread-project-assignments":{}}\n';
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(stateFile, original);
    let stdout = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "add", projectRoot, "--dry-run"],
      {
        cwd: codexHome,
        env: {},
        interactive: false,
        lifecycle: {
          listRunning: async () => {
            throw new Error("Desktop must not be inspected during dry-run");
          },
          requestGracefulQuit: async () => undefined,
        },
        platform: "darwin",
        stderr: () => undefined,
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
        uuid: () => "88888888-8888-4888-8888-888888888888",
      },
    );

    expect(exitCode).toBe(0);
    expect(stdout).toContain("Dry run: no changes written.");
    expect(await readFile(stateFile, "utf8")).toBe(original);
    expect(await readdir(codexHome)).toEqual([
      ".codex-global-state.json",
      "dry-project",
    ]);
  });

  it("requires confirmation for deep removal and then converts sessions", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-mutation-"),
    );
    temporaryDirectories.push(codexHome);
    const projectRoot = path.join(codexHome, "project");
    await mkdir(projectRoot);
    const id = "99999999-9999-4999-8999-999999999999";
    const original = `${JSON.stringify({
      "local-projects": {
        [id]: {
          createdAt: 1,
          id,
          name: "Remove Me",
          rootPaths: [projectRoot],
          updatedAt: 2,
        },
      },
      "pinned-project-ids": [],
      "project-order": [id],
      "projectless-thread-ids": [],
      "sidebar-project-thread-orders": { [id]: ["session-1"] },
      "thread-project-assignments": { "session-1": id },
    })}\n`;
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(stateFile, original);
    const sessionDirectory = path.join(codexHome, "sessions", "2026", "08", "11");
    await mkdir(sessionDirectory, { recursive: true });
    const transcriptFile = path.join(
      sessionDirectory,
      "rollout-session-1.jsonl",
    );
    await writeFile(transcriptFile, "preserved transcript");
    const runtime = {
      cwd: codexHome,
      env: {},
      interactive: false,
      lifecycle: {
        listRunning: async () => [],
        requestGracefulQuit: async () => undefined,
      },
      platform: "darwin" as const,
      stderr: () => undefined,
      stdout: () => undefined,
      userHome: "/Users/sanitized",
    };

    expect(
      await runCli(
        ["--codex-home", codexHome, "remove", "Remove Me", "--deep"],
        runtime,
      ),
    ).toBe(3);
    expect(await readFile(stateFile, "utf8")).toBe(original);

    expect(
      await runCli(
        [
          "--codex-home",
          codexHome,
          "remove",
          "Remove Me",
          "--deep",
          "--yes",
        ],
        runtime,
      ),
    ).toBe(0);
    const installed = JSON.parse(await readFile(stateFile, "utf8")) as {
      "local-projects": Record<string, unknown>;
      "projectless-thread-ids": string[];
      "thread-project-assignments": Record<string, string>;
    };
    expect(installed["local-projects"]).toEqual({});
    expect(installed["thread-project-assignments"]).toEqual({});
    expect(installed["projectless-thread-ids"]).toEqual(["session-1"]);
    expect(await readFile(transcriptFile, "utf8")).toBe("preserved transcript");
  });

  it("wires rename and every folder subcommand through the transaction pipeline", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-mutation-"),
    );
    temporaryDirectories.push(codexHome);
    const roots = ["root-one", "root-two", "extra", "replacement"].map(
      (name) => path.join(codexHome, name),
    );
    await Promise.all(roots.map((root) => mkdir(root)));
    const [rootOne, rootTwo, extra, replacement] = roots as [
      string,
      string,
      string,
      string,
    ];
    const id = "aaaaaaaa-1111-4111-8111-111111111111";
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(
      stateFile,
      `${JSON.stringify({
        "local-projects": {
          [id]: {
            createdAt: 1,
            id,
            name: "Original",
            rootPaths: [rootOne, rootTwo],
            updatedAt: 2,
          },
        },
        "pinned-project-ids": [],
        "project-order": [id],
        "projectless-thread-ids": [],
        "sidebar-project-thread-orders": { [id]: [] },
        "thread-project-assignments": {},
      })}\n`,
    );
    let stdout = "";
    const runtime = {
      cwd: codexHome,
      env: {},
      interactive: false,
      lifecycle: {
        listRunning: async () => [],
        requestGracefulQuit: async () => undefined,
      },
      now: () => new Date(2026, 7, 11, 13, 0, 0, 0),
      platform: "darwin" as const,
      stderr: () => undefined,
      stdout: (text: string) => {
        stdout += text;
      },
      userHome: "/Users/sanitized",
    };

    expect(
      await runCli(
        ["--codex-home", codexHome, "rename", id, "Renamed"],
        runtime,
      ),
    ).toBe(0);
    expect(
      await runCli(
        ["--codex-home", codexHome, "folder", "add", id, extra],
        runtime,
      ),
    ).toBe(0);
    expect(
      await runCli(
        ["--codex-home", codexHome, "folder", "primary", id, extra],
        runtime,
      ),
    ).toBe(0);
    expect(
      await runCli(
        [
          "--codex-home",
          codexHome,
          "folder",
          "replace",
          id,
          rootOne,
          replacement,
        ],
        runtime,
      ),
    ).toBe(0);
    expect(
      await runCli(
        ["--codex-home", codexHome, "folder", "remove", id, rootTwo],
        runtime,
      ),
    ).toBe(0);

    const installed = JSON.parse(await readFile(stateFile, "utf8")) as {
      "local-projects": Record<
        string,
        { name: string; rootPaths: string[] }
      >;
    };
    expect(installed["local-projects"][id]).toEqual(
      expect.objectContaining({
        name: "Renamed",
        rootPaths: [extra, replacement],
      }),
    );

    stdout = "";
    expect(
      await runCli(
        ["--codex-home", codexHome, "folder", "list", id, "--json"],
        runtime,
      ),
    ).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      folders: [
        { path: extra, primary: true },
        { path: replacement, primary: false },
      ],
      project: { id, name: "Renamed" },
      schemaVersion: 1,
    });
  });

  it("supports only long-form force for missing known containers", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-mutation-"),
    );
    temporaryDirectories.push(codexHome);
    const projectRoot = path.join(codexHome, "forced-project");
    await mkdir(projectRoot);
    const stateFile = path.join(codexHome, ".codex-global-state.json");
    await writeFile(stateFile, "{}\n");
    const runtime = {
      cwd: codexHome,
      env: {},
      interactive: false,
      lifecycle: {
        listRunning: async () => [],
        requestGracefulQuit: async () => undefined,
      },
      platform: "darwin" as const,
      stderr: () => undefined,
      stdout: () => undefined,
      userHome: "/Users/sanitized",
      uuid: () => "bbbbbbbb-1111-4111-8111-111111111111",
    };

    expect(
      await runCli(
        ["--codex-home", codexHome, "add", projectRoot],
        runtime,
      ),
    ).toBe(3);
    expect(await readFile(stateFile, "utf8")).toBe("{}\n");
    expect(
      await runCli(
        ["--codex-home", codexHome, "add", projectRoot, "-f"],
        runtime,
      ),
    ).toBe(2);
    expect(
      await runCli(
        ["--codex-home", codexHome, "add", projectRoot, "--force"],
        runtime,
      ),
    ).toBe(0);

    const installed = JSON.parse(await readFile(stateFile, "utf8")) as Record<
      string,
      unknown
    >;
    expect(installed).toHaveProperty("local-projects");
    expect(installed).toHaveProperty("thread-project-assignments");
  });
});
