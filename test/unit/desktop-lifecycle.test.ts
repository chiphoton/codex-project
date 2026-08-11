import { describe, expect, it } from "vitest";
import {
  createMacDesktopLifecycle,
  createWindowsDesktopLifecycle,
  type CommandRunner,
} from "../../src/platform/desktop-lifecycle.js";

describe("macOS Desktop lifecycle adapter", () => {
  it("recognizes signed-app-style bundle processes but ignores CLI names", async () => {
    const commands: Array<{ args: readonly string[]; executable: string }> = [];
    const run: CommandRunner = async (executable, args) => {
      commands.push({ args, executable });
      if (executable === "ps") {
        return {
          exitCode: 0,
          stderr: "",
          stdout: [
            "101 /Applications/Codex.app/Contents/MacOS/Codex /Applications/Codex.app/Contents/MacOS/Codex",
            "102 /Applications/ChatGPT.app/Contents/MacOS/ChatGPT /Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
            "103 /usr/local/bin/codex codex --help",
            "104 /Applications/Other.app/Contents/MacOS/Other /Applications/Other.app/Contents/MacOS/Other",
          ].join("\n"),
        };
      }
      return { exitCode: 0, stderr: "", stdout: "" };
    };
    const lifecycle = createMacDesktopLifecycle(run);

    const processes = await lifecycle.listRunning();
    expect(processes).toEqual([
      {
        name: "Codex",
        path: "/Applications/Codex.app/Contents/MacOS/Codex",
        pid: 101,
      },
      {
        name: "ChatGPT",
        path: "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
        pid: 102,
      },
    ]);

    await lifecycle.requestGracefulQuit(processes);
    const quitCommands = commands.filter(({ executable }) => executable === "osascript");
    expect(quitCommands).toHaveLength(2);
    expect(JSON.stringify(quitCommands)).not.toMatch(/kill/i);
  });
});

describe("Windows Desktop lifecycle adapter", () => {
  it("requests CloseMainWindow for relevant processes and never force-kills", async () => {
    const commands: Array<{ args: readonly string[]; executable: string }> = [];
    const run: CommandRunner = async (executable, args) => {
      commands.push({ args, executable });
      if (commands.length === 1) {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify([
            {
              Id: 201,
              Path: "C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0\\Codex.exe",
              ProcessName: "Codex",
            },
            {
              Id: 202,
              Path: "C:\\Tools\\CodexHelper.exe",
              ProcessName: "CodexHelper",
            },
          ]),
        };
      }
      return { exitCode: 0, stderr: "", stdout: "" };
    };
    const lifecycle = createWindowsDesktopLifecycle(run);

    const processes = await lifecycle.listRunning();
    expect(processes).toEqual([
      {
        name: "Codex",
        path: "C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0\\Codex.exe",
        pid: 201,
      },
    ]);
    await lifecycle.requestGracefulQuit(processes);

    const serialized = JSON.stringify(commands.slice(1));
    expect(serialized).toContain("CloseMainWindow");
    expect(serialized).not.toContain("Stop-Process");
    expect(serialized).not.toMatch(/taskkill/i);
  });
});
