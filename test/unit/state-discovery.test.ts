import { describe, expect, it } from "vitest";
import { resolveStateLocation } from "../../src/state/discovery.js";

describe("state discovery", () => {
  it("uses explicit Codex home before the environment and OS home", () => {
    expect(
      resolveStateLocation({
        codexHome: "./fixture-home",
        cwd: "/work/tests",
        env: { CODEX_HOME: "/from/environment" },
        platform: "posix",
        userHome: "/Users/example",
      }),
    ).toEqual({
      codexHome: "/work/tests/fixture-home",
      configDirectory: "/Users/example/.config/codex-project",
      stateFile: "/work/tests/fixture-home/.codex-global-state.json",
    });
  });

  it("falls back from a non-empty environment value to the OS home", () => {
    expect(
      resolveStateLocation({
        cwd: "/work",
        env: { CODEX_HOME: "/from/environment" },
        platform: "posix",
        userHome: "/Users/example",
      }).codexHome,
    ).toBe("/from/environment");

    expect(
      resolveStateLocation({
        cwd: "/work",
        env: { CODEX_HOME: "" },
        platform: "posix",
        userHome: "/Users/example",
      }).codexHome,
    ).toBe("/Users/example/.codex");
  });

  it("normalizes native Windows locations", () => {
    expect(
      resolveStateLocation({
        codexHome: ".\\fixture-home",
        cwd: "C:\\work\\tests",
        env: {},
        platform: "win32",
        userHome: "C:\\Users\\Example",
      }),
    ).toEqual({
      codexHome: "C:\\work\\tests\\fixture-home",
      configDirectory: "C:\\Users\\Example\\.config\\codex-project",
      stateFile:
        "C:\\work\\tests\\fixture-home\\.codex-global-state.json",
    });
  });

  it("keeps absolute Windows Codex home unchanged in posix-mode resolution", () => {
    expect(
      resolveStateLocation({
        codexHome: "C:\\Users\\Example\\AppData\\Local\\Temp\\codex-home",
        cwd: "D:\\work\\repo",
        env: {},
        platform: "posix",
        userHome: "/Users/example",
      }),
    ).toEqual({
      codexHome: "C:\\Users\\Example\\AppData\\Local\\Temp\\codex-home",
      configDirectory: "/Users/example/.config/codex-project",
      stateFile:
        "C:\\Users\\Example\\AppData\\Local\\Temp\\codex-home/.codex-global-state.json",
    });
  });
});
