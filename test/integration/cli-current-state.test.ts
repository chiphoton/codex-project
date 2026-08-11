import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli, type CliRuntime } from "../../src/command.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

interface Invocation {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

async function invoke(
  codexHome: string,
  args: readonly string[],
  style: Pick<CliRuntime, "colors" | "hyperlinks"> = {},
): Promise<Invocation> {
  let stdout = "";
  let stderr = "";
  const runtime: CliRuntime = {
    ...style,
    cwd: codexHome,
    env: {},
    inspectDirectory: async (directory) => ({
      exists: true,
      identity: directory,
      isDirectory: true,
    }),
    platform: "darwin",
    stderr: (text: string) => {
      stderr += text;
    },
    stdout: (text: string) => {
      stdout += text;
    },
    userHome: "/Users/sanitized",
  };
  const exitCode = await runCli(
    ["--codex-home", codexHome, ...args],
    runtime,
  );
  return { exitCode, stderr, stdout };
}

describe("current Desktop state read-only CLI", () => {
  it("supports every read-only command without changing state or backups", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-current-state-"),
    );
    temporaryDirectories.push(codexHome);
    const state = await readFile(
      new URL("../fixtures/current-global-state.json", import.meta.url),
      "utf8",
    );
    const statePath = path.join(codexHome, ".codex-global-state.json");
    const backupName =
      ".codex-global-state.json.backups-20260811_123456_789.json";
    const backupPath = path.join(codexHome, backupName);
    await writeFile(statePath, state);
    await writeFile(backupPath, state);
    const initialEntries = await readdir(codexHome);

    const list = await invoke(codexHome, ["list", "--all", "--json"]);
    expect(list).toMatchObject({ exitCode: 0, stderr: "" });
    expect(JSON.parse(list.stdout)).toMatchObject({
      projects: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          sessionCount: 1,
          status: "visible",
        },
      ],
      schemaVersion: 1,
    });
    const humanList = await invoke(codexHome, ["list"]);
    expect(humanList).toMatchObject({ exitCode: 0, stderr: "" });
    expect(humanList.stdout).toContain("Projects (1)\n\n1. Current Shape [visible");
    expect(humanList.stdout).not.toContain("\t");

    const detailedList = await invoke(codexHome, [
      "list",
      "Current Shape",
      "--json",
    ]);
    expect(detailedList).toMatchObject({ exitCode: 0, stderr: "" });
    expect(JSON.parse(detailedList.stdout)).toMatchObject({
      projects: [
        {
          sessions: [
            {
              id: "session-current",
              order: 0,
              workingDirectory: "/virtual/current-shape",
            },
          ],
        },
      ],
    });
    const humanDetailedList = await invoke(codexHome, [
      "list",
      "Current Shape",
    ]);
    expect(humanDetailedList).toMatchObject({ exitCode: 0, stderr: "" });
    expect(humanDetailedList.stdout).toContain("Session details:");
    expect(humanDetailedList.stdout).not.toContain("\t");

    const folders = await invoke(codexHome, [
      "folder",
      "list",
      "Current Shape",
      "--json",
    ]);
    expect(folders).toMatchObject({ exitCode: 0, stderr: "" });
    expect(JSON.parse(folders.stdout)).toMatchObject({
      folders: [
        {
          path: "/virtual/current-shape",
          primary: true,
        },
      ],
      project: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Current Shape",
      },
      schemaVersion: 1,
    });
    const humanFolders = await invoke(codexHome, [
      "folder",
      "list",
      "Current Shape",
    ]);
    expect(humanFolders).toMatchObject({ exitCode: 0, stderr: "" });
    expect(humanFolders.stdout).toContain(
      "Project: Current Shape [visible]\nID: 11111111-1111-4111-8111-111111111111",
    );
    expect(humanFolders.stdout).not.toContain("\t");

    const doctor = await invoke(codexHome, ["doctor", "--json"]);
    expect(doctor).toMatchObject({ exitCode: 0, stderr: "" });
    expect(JSON.parse(doctor.stdout)).toEqual({
      findings: [],
      healthy: true,
      schemaVersion: 1,
    });
    const humanDoctor = await invoke(codexHome, ["doctor"]);
    expect(humanDoctor).toEqual({
      exitCode: 0,
      stderr: "",
      stdout: "Doctor: healthy\nNo findings.\n",
    });

    const backups = await invoke(codexHome, [
      "doctor",
      "backups",
      "--json",
    ]);
    expect(backups).toMatchObject({ exitCode: 0, stderr: "" });
    expect(JSON.parse(backups.stdout)).toMatchObject({
      backups: [{ path: backupPath, valid: true }],
      schemaVersion: 1,
    });
    const humanBackups = await invoke(codexHome, ["doctor", "backups"]);
    expect(humanBackups).toMatchObject({ exitCode: 0, stderr: "" });
    expect(humanBackups.stdout).toContain(
      "Backups (1)\n\n1. 20260811_123456_789 [valid]",
    );
    expect(humanBackups.stdout).not.toContain("\t");

    const styledList = await invoke(codexHome, ["list"], {
      colors: true,
      hyperlinks: true,
    });
    expect(styledList.stdout).toContain(
      "\u001B[1;38;5;147mCurrent Shape\u001B[0m",
    );
    expect(styledList.stdout).toContain(
      "\u001B]8;;file:///virtual/current-shape\u001B\\",
    );
    const styledJson = await invoke(codexHome, ["list", "--json"], {
      colors: true,
      hyperlinks: true,
    });
    expect(styledJson.stdout).not.toContain("\u001B");
    expect(JSON.parse(styledJson.stdout)).toMatchObject({ schemaVersion: 1 });

    expect(await readFile(statePath, "utf8")).toBe(state);
    expect(await readFile(backupPath, "utf8")).toBe(state);
    expect(await readdir(codexHome)).toEqual(initialEntries);
  });

  it("diagnoses current object-valued assignment and order conflicts", async () => {
    const codexHome = await mkdtemp(
      path.join(os.tmpdir(), "codex-project-current-state-"),
    );
    temporaryDirectories.push(codexHome);
    const fixture = JSON.parse(
      await readFile(
        new URL("../fixtures/current-global-state.json", import.meta.url),
        "utf8",
      ),
    ) as Record<string, unknown>;
    fixture["projectless-thread-ids"] = ["session-current"];
    fixture["sidebar-project-thread-orders"] = {
      "11111111-1111-4111-8111-111111111111": {
        threadIds: ["session-current", "unassigned", "session-current"],
      },
    };
    await writeFile(
      path.join(codexHome, ".codex-global-state.json"),
      `${JSON.stringify(fixture)}\n`,
    );

    const result = await invoke(codexHome, ["doctor", "--json"]);
    expect(result).toMatchObject({ exitCode: 4, stderr: "" });
    const codes = (
      JSON.parse(result.stdout) as { findings: Array<{ code: string }> }
    ).findings.map(({ code }) => code);
    expect(codes).toContain("CONTRADICTORY_SESSION_MEMBERSHIP");
    expect(codes).toContain("DUPLICATE_SESSION_ORDER");
    expect(codes).toContain("UNASSIGNED_SESSION_ORDER");

    const humanResult = await invoke(codexHome, ["doctor"]);
    expect(humanResult).toMatchObject({ exitCode: 4, stderr: "" });
    expect(humanResult.stdout).toContain("Doctor: issues found\nFindings:");
    expect(humanResult.stdout).not.toContain("\t");
  });
});
