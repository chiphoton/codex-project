import { describe, expect, it } from "vitest";
import {
  formatBackups,
  formatDoctor,
} from "../../src/commands/doctor.js";
import {
  formatFolderList,
  formatProjectList,
} from "../../src/commands/list.js";

describe("human-readable output", () => {
  it("formats projects and detailed sessions as labeled blocks", () => {
    const output = formatProjectList({
      projects: [
        {
          folderCount: 2,
          id: "11111111-1111-4111-8111-111111111111",
          missingFolders: ["/very/long/project/folder/missing"],
          name: "A deliberately long project name",
          primaryFolder: "/very/long/project/folder/primary",
          sessionCount: 1,
          sessions: [
            {
              id: "session-one",
              localStatus: "active",
              order: 0,
              title: "A detailed session",
              updatedAt: 1770000099000,
              workingDirectory: "/very/long/project/folder/primary",
            },
          ],
          status: "visible",
        },
      ],
      schemaVersion: 1,
    });

    expect(output).toBe(
      [
        "Projects (1)",
        "",
        "1. A deliberately long project name [visible, 1 missing folder] (2 folders, 1 session)",
        "   ID: 11111111-1111-4111-8111-111111111111",
        "   Primary folder: /very/long/project/folder/primary",
        "   Session details:",
        "     1. A detailed session [active]",
        "        ID: session-one",
        "        Working directory: /very/long/project/folder/primary",
        "",
      ].join("\n"),
    );
    expect(output).not.toContain("\t");
  });

  it("uses a calm palette and terminal folder hyperlinks when enabled", () => {
    const output = formatProjectList(
      {
        projects: [
          {
            folderCount: 2,
            id: "11111111-1111-4111-8111-111111111111",
            missingFolders: [],
            name: "Rose Garden",
            primaryFolder: "/work/rose garden",
            sessionCount: 3,
            status: "visible",
          },
          {
            folderCount: 1,
            id: "22222222-2222-4222-8222-222222222222",
            missingFolders: [],
            name: "Quiet Archive",
            primaryFolder: "/work/archive",
            sessionCount: 0,
            status: "hidden",
          },
          {
            folderCount: 0,
            id: "33333333-3333-4333-8333-333333333333",
            missingFolders: [],
            name: null,
            primaryFolder: null,
            sessionCount: 1,
            status: "stale",
          },
        ],
        schemaVersion: 1,
      },
      { colors: true, hyperlinks: true },
    );

    expect(output).toContain("\u001B[1;38;5;147mRose Garden\u001B[0m");
    expect(output).toContain("\u001B[38;5;108mvisible\u001B[0m");
    expect(output).toContain("\u001B[38;5;245mhidden\u001B[0m");
    expect(output).toContain("\u001B[38;5;245mstale\u001B[0m");
    expect(output).toContain("\u001B[1;38;5;180m2\u001B[0m folders");
    expect(output).toContain("\u001B[1;38;5;110m3\u001B[0m sessions");
    expect(output).toContain(
      "\u001B[1;38;5;111m11111111-1111-4111-8111-111111111111\u001B[0m",
    );
    expect(output).toContain(
      "\u001B]8;;file:///work/rose%20garden\u001B\\\u001B[4;38;5;80m/work/rose garden\u001B[0m\u001B]8;;\u001B\\",
    );
  });

  it("formats doctor findings with a summary and labeled context", () => {
    const output = formatDoctor({
      findings: [
        {
          code: "BROKEN_STATE",
          fixable: false,
          message: "The state needs attention.",
          path: "/a/long/state/path",
          projectId: "project-one",
          severity: "error",
        },
        {
          code: "MISSING_FOLDER",
          fixable: true,
          message: "A project folder is missing.",
          severity: "warning",
          sessionId: "session-one",
        },
      ],
      healthy: false,
      schemaVersion: 1,
    });

    expect(output).toBe(
      [
        "Doctor: issues found",
        "Findings: 1 error, 1 warning",
        "",
        "1. ERROR [BROKEN_STATE]",
        "   The state needs attention.",
        "   Project: project-one",
        "   Path: /a/long/state/path",
        "   Fixable: no",
        "",
        "2. WARNING [MISSING_FOLDER]",
        "   A project folder is missing.",
        "   Session: session-one",
        "   Fixable: yes",
        "",
      ].join("\n"),
    );
    expect(output).not.toContain("\t");
  });

  it("colors doctor severity and links diagnostic paths when enabled", () => {
    const output = formatDoctor(
      {
        findings: [
          {
            code: "MISSING_FOLDER",
            fixable: true,
            message: "A project folder is missing.",
            path: "/work/missing folder",
            projectId: "project-one",
            severity: "warning",
          },
        ],
        healthy: false,
        schemaVersion: 1,
      },
      { colors: true, hyperlinks: true },
    );

    expect(output).toContain("\u001B[1;38;5;179mDoctor: issues found\u001B[0m");
    expect(output).toContain("\u001B[1;38;5;179mWARNING\u001B[0m");
    expect(output).toContain("\u001B[1;38;5;111mproject-one\u001B[0m");
    expect(output).toContain(
      "\u001B]8;;file:///work/missing%20folder\u001B\\\u001B[4;38;5;80m/work/missing folder\u001B[0m\u001B]8;;\u001B\\",
    );
  });

  it("formats backup records as labeled blocks", () => {
    const output = formatBackups({
      backups: [
        {
          path: "/a/long/backup/path.json",
          size: 1234,
          timestamp: "20260811_123456_789",
          valid: true,
        },
      ],
      schemaVersion: 1,
    });

    expect(output).toBe(
      [
        "Backups (1)",
        "",
        "1. 20260811_123456_789 [valid]",
        "   Size: 1234 bytes",
        "   Path: /a/long/backup/path.json",
        "",
      ].join("\n"),
    );
    expect(output).not.toContain("\t");
  });

  it("formats project folders as labeled blocks", () => {
    const output = formatFolderList({
      folders: [
        {
          exists: true,
          path: "/a/long/primary/folder",
          primary: true,
        },
        {
          exists: false,
          path: "/a/long/additional/folder",
          primary: false,
        },
      ],
      project: {
        id: "project-one",
        name: "A project",
        status: "visible",
      },
      schemaVersion: 1,
    });

    expect(output).toBe(
      [
        "Project: A project [visible]",
        "ID: project-one",
        "",
        "Folders (2)",
        "",
        "1. /a/long/primary/folder",
        "   Role: primary",
        "   Status: present",
        "",
        "2. /a/long/additional/folder",
        "   Role: additional",
        "   Status: missing",
        "",
      ].join("\n"),
    );
    expect(output).not.toContain("\t");
  });

  it("uses concise empty and healthy states", () => {
    expect(
      formatProjectList({ projects: [], schemaVersion: 1 }),
    ).toBe("No projects found.\n");
    expect(
      formatDoctor({ findings: [], healthy: true, schemaVersion: 1 }),
    ).toBe("Doctor: healthy\nNo findings.\n");
    expect(
      formatBackups({ backups: [], schemaVersion: 1 }),
    ).toBe("No backups found.\n");
  });
});
