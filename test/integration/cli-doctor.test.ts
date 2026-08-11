import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

describe("doctor CLI", () => {
  it("reports a healthy temporary state with stable JSON output", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-doctor-"),
    );
    temporaryDirectories.push(codexHome);
    const projectRoot = path.join(codexHome, "project");
    await mkdir(projectRoot);
    const id = "11111111-1111-4111-8111-111111111111";
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      `${JSON.stringify(
        {
          "local-projects": {
            [id]: {
              createdAt: 1,
              id,
              name: "Healthy",
              rootPaths: [projectRoot],
              updatedAt: 2,
            },
          },
          "pinned-project-ids": [],
          "project-order": [id],
          "projectless-thread-ids": [],
          "sidebar-project-thread-orders": { [id]: [] },
          "thread-project-assignments": {},
        },
        null,
        2,
      )}\n`,
    );
    let stdout = "";
    let stderr = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "doctor", "--json"],
      {
        cwd: codexHome,
        env: {},
        platform: "darwin",
        stderr: (text: string) => {
          stderr += text;
        },
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
      },
    );

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      findings: [],
      healthy: true,
      schemaVersion: 1,
    });
  });

  it("returns the unhealthy status for missing roots and stale assignments", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-doctor-"),
    );
    temporaryDirectories.push(codexHome);
    const fixture = await import("node:fs/promises").then(({ readFile }) =>
      readFile(new URL("../fixtures/global-state.json", import.meta.url), "utf8"),
    );
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      fixture,
    );
    let stdout = "";
    let stderr = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "doctor", "--json"],
      {
        cwd: codexHome,
        env: {},
        platform: "darwin",
        stderr: (text: string) => {
          stderr += text;
        },
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
      },
    );

    expect(exitCode).toBe(4);
    expect(stderr).toBe("");
    const output = JSON.parse(stdout) as {
      findings: Array<{ code: string }>;
      healthy: boolean;
    };
    expect(output.healthy).toBe(false);
    expect(output.findings.map(({ code }) => code)).toContain(
      "MISSING_PROJECT_FOLDER",
    );
    expect(output.findings.map(({ code }) => code)).toContain(
      "STALE_PROJECT_ASSIGNMENT",
    );
  });

  it("reports malformed JSON as a doctor finding rather than an operational crash", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-doctor-"),
    );
    temporaryDirectories.push(codexHome);
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      "{broken",
    );
    let stdout = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "doctor", "--json"],
      {
        cwd: codexHome,
        env: {},
        platform: "darwin",
        stderr: () => undefined,
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
      },
    );

    expect(exitCode).toBe(4);
    expect(JSON.parse(stdout)).toMatchObject({
      findings: [{ code: "STATE_MALFORMED_JSON", severity: "error" }],
      healthy: false,
      schemaVersion: 1,
    });
  });

  it("detects distinct stored paths that resolve to the same folder identity", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-doctor-"),
    );
    temporaryDirectories.push(codexHome);
    const firstId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const secondId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      `${JSON.stringify({
        "local-projects": {
          [firstId]: {
            createdAt: 1,
            id: firstId,
            name: "Canonical One",
            rootPaths: ["/virtual/one"],
            updatedAt: 2,
          },
          [secondId]: {
            createdAt: 1,
            id: secondId,
            name: "Canonical Two",
            rootPaths: ["/virtual/two"],
            updatedAt: 2,
          },
        },
        "pinned-project-ids": [],
        "project-order": [firstId, secondId],
        "projectless-thread-ids": [],
        "sidebar-project-thread-orders": { [firstId]: [], [secondId]: [] },
        "thread-project-assignments": {},
      })}\n`,
    );
    let stdout = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "doctor", "--json"],
      {
        cwd: codexHome,
        env: {},
        inspectDirectory: async (_directory) => ({
          exists: true,
          identity: "/real/shared-target",
          isDirectory: true,
        }),
        platform: "darwin",
        stderr: () => undefined,
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
      },
    );

    expect(exitCode).toBe(4);
    expect(
      (JSON.parse(stdout) as { findings: Array<{ code: string }> }).findings.map(
        ({ code }) => code,
      ),
    ).toContain("DUPLICATE_PROJECT_ROOT");
  });

  it("validates timestamped CLI backups without treating exports as state", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-doctor-"),
    );
    temporaryDirectories.push(codexHome);
    const state = {
      "local-projects": {},
      "pinned-project-ids": [],
      "project-order": [],
      "projectless-thread-ids": [],
      "sidebar-project-thread-orders": {},
      "thread-project-assignments": {},
    };
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      `${JSON.stringify(state)}\n`,
    );
    await writeFile(
      path.join(
        codexHome,
        ".codex-global-state.json.backups-20260811_123456_789.json",
      ),
      '{"format":"codex-project-export","schemaVersion":1,"projects":[]}',
    );
    let stdout = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "doctor", "--json"],
      {
        cwd: codexHome,
        env: {},
        platform: "darwin",
        stderr: () => undefined,
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
      },
    );

    expect(exitCode).toBe(4);
    expect(
      (JSON.parse(stdout) as { findings: Array<{ code: string }> }).findings.map(
        ({ code }) => code,
      ),
    ).toContain("INVALID_BACKUP");
  });

  it("reports duplicate, unassigned, and wrong-project session ordering", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-doctor-"),
    );
    temporaryDirectories.push(codexHome);
    const firstId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const secondId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      `${JSON.stringify({
        "local-projects": {
          [firstId]: {
            createdAt: 1,
            id: firstId,
            name: "One",
            rootPaths: [codexHome],
            updatedAt: 2,
          },
          [secondId]: {
            createdAt: 1,
            id: secondId,
            name: "Two",
            rootPaths: [path.join(codexHome, "two")],
            updatedAt: 2,
          },
        },
        "pinned-project-ids": [],
        "project-order": [firstId, secondId],
        "projectless-thread-ids": [],
        "sidebar-project-thread-orders": {
          [firstId]: ["session-one", "unassigned", "session-one", "session-two"],
          [secondId]: ["session-two"],
        },
        "thread-project-assignments": {
          "session-one": firstId,
          "session-two": secondId,
        },
      })}\n`,
    );
    let stdout = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "doctor", "--json"],
      {
        cwd: codexHome,
        env: {},
        inspectDirectory: async (directory) => ({
          exists: true,
          identity: directory,
          isDirectory: true,
        }),
        platform: "darwin",
        stderr: () => undefined,
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
      },
    );

    expect(exitCode).toBe(4);
    const codes = (
      JSON.parse(stdout) as { findings: Array<{ code: string }> }
    ).findings.map(({ code }) => code);
    expect(codes).toContain("DUPLICATE_SESSION_ORDER");
    expect(codes).toContain("UNASSIGNED_SESSION_ORDER");
    expect(codes).toContain("WRONG_PROJECT_SESSION_ORDER");
  });

  it("lists valid timestamped backups without mutating them", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-doctor-"),
    );
    temporaryDirectories.push(codexHome);
    const state = `${JSON.stringify({
      "local-projects": {},
      "pinned-project-ids": [],
      "project-order": [],
      "projectless-thread-ids": [],
      "sidebar-project-thread-orders": {},
      "thread-project-assignments": {},
    })}\n`;
    await writeFile(path.join(codexHome, ".codex-global-state.json"), state);
    const backupName =
      ".codex-global-state.json.backups-20260811_123456_789.json";
    await writeFile(path.join(codexHome, backupName), state);
    let stdout = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "doctor", "backups", "--json"],
      {
        cwd: codexHome,
        env: {},
        platform: "darwin",
        stderr: () => undefined,
        stdout: (text: string) => {
          stdout += text;
        },
        userHome: "/Users/sanitized",
      },
    );

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      backups: [
        expect.objectContaining({
          path: path.join(codexHome, backupName),
          timestamp: "20260811_123456_789",
          valid: true,
        }),
      ],
      schemaVersion: 1,
    });
    expect(await readFile(path.join(codexHome, backupName), "utf8")).toBe(state);
  });
});
