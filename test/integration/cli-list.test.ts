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

describe("list CLI", () => {
  it("lists visible, hidden, and stale projects as JSON without writing", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-list-"),
    );
    temporaryDirectories.push(codexHome);
    const fixture = await readFile(
      new URL("../fixtures/global-state.json", import.meta.url),
      "utf8",
    );
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      fixture,
    );
    let stdout = "";
    let stderr = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "list", "--all", "--json"],
      {
        cwd: "/Users/example/work",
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
    const output = JSON.parse(stdout) as {
      projects: Array<{ id: string; sessionCount: number; status: string }>;
      schemaVersion: number;
    };
    expect(output.schemaVersion).toBe(1);
    expect(output.projects.map(({ status }) => status)).toEqual([
      "visible",
      "visible",
      "visible",
      "hidden",
      "stale",
    ]);
    expect(
      output.projects.find(
        ({ id }) => id === "11111111-1111-4111-8111-111111111111",
      )?.sessionCount,
    ).toBe(1);
    expect(await readFile(path.join(codexHome, ".codex-global-state.json"), "utf8")).toBe(
      fixture,
    );
    expect(await readdir(codexHome)).toEqual([".codex-global-state.json"]);
  });

  it("shows metadata-only session details for an exact project selector", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-cli-list-"),
    );
    temporaryDirectories.push(codexHome);
    const fixture = await readFile(
      new URL("../fixtures/global-state.json", import.meta.url),
      "utf8",
    );
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      fixture,
    );
    await writeFile(
      path.join(codexHome, "session_index.jsonl"),
      `${JSON.stringify({
        id: "session-visible",
        title: "Sanitized session",
        updatedAt: 1770000099000,
      })}\n`,
    );
    const activeDirectory = path.join(codexHome, "sessions", "2026", "08", "11");
    await mkdir(activeDirectory, { recursive: true });
    await writeFile(
      path.join(activeDirectory, "rollout-session-visible.jsonl"),
      "this transcript body must not be read",
    );
    let stdout = "";

    const exitCode = await runCli(
      ["--codex-home", codexHome, "list", "Alpha", "--json"],
      {
        cwd: "/Users/example/work",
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
    const output = JSON.parse(stdout) as {
      projects: Array<{
        sessions: Array<{
          id: string;
          localStatus: string;
          title: string;
          workingDirectory: string;
        }>;
      }>;
    };
    expect(output.projects[0]?.sessions).toEqual([
      expect.objectContaining({
        id: "session-visible",
        localStatus: "active",
        title: "Sanitized session",
        workingDirectory: "/Users/example/work/alpha",
      }),
    ]);
    expect(stdout).not.toContain("transcript body");
  });
});
