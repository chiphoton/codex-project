import { execFile } from "node:child_process";
import type { DesktopLifecycle, DesktopProcess } from "./desktop-guard.js";

export interface CommandResult {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

export type CommandRunner = (
  executable: string,
  args: readonly string[],
) => Promise<CommandResult>;

export const runCommand: CommandRunner = (executable, args) =>
  new Promise((resolve, reject) => {
    execFile(
      executable,
      [...args],
      { encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        if (error !== null && error.code === undefined) {
          reject(error);
          return;
        }
        resolve({
          exitCode:
            error !== null && typeof error.code === "number" ? error.code : 0,
          stderr,
          stdout,
        });
      },
    );
  });

function requireSuccess(result: CommandResult, operation: string): void {
  if (result.exitCode !== 0) {
    throw new Error(`${operation} failed with exit code ${result.exitCode}`);
  }
}

function canonicalAppName(value: string): "ChatGPT" | "Codex" | undefined {
  const lower = value.toLowerCase();
  if (lower === "codex") {
    return "Codex";
  }
  if (lower === "chatgpt") {
    return "ChatGPT";
  }
  return undefined;
}

function parseMacProcessTable(stdout: string): DesktopProcess[] {
  const processes: DesktopProcess[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\S+)/.exec(line);
    if (match === null) {
      continue;
    }
    const pid = Number(match[1]);
    const executable = match[2];
    if (executable === undefined) {
      continue;
    }
    const bundle = /\/(Codex|ChatGPT)\.app\/Contents\/MacOS\/(Codex|ChatGPT)$/i.exec(
      executable,
    );
    if (bundle === null || bundle[1]?.toLowerCase() !== bundle[2]?.toLowerCase()) {
      continue;
    }
    const name = canonicalAppName(bundle[1] ?? "");
    if (name !== undefined && Number.isSafeInteger(pid)) {
      processes.push({ name, path: executable, pid });
    }
  }
  return processes;
}

export function createMacDesktopLifecycle(
  run: CommandRunner = runCommand,
): DesktopLifecycle {
  return {
    async listRunning() {
      const result = await run("ps", ["-axo", "pid=,comm=,args="]);
      requireSuccess(result, "macOS process inspection");
      return parseMacProcessTable(result.stdout);
    },
    async requestGracefulQuit(processes) {
      const names = [...new Set(processes.map(({ name }) => name))];
      for (const name of names) {
        const result = await run("osascript", [
          "-e",
          `tell application ${JSON.stringify(name)} to quit`,
        ]);
        requireSuccess(result, `Graceful quit request for ${name}`);
      }
    },
  };
}

interface WindowsProcessRecord {
  readonly Id?: unknown;
  readonly Path?: unknown;
  readonly ProcessName?: unknown;
}

function parseWindowsProcesses(stdout: string): DesktopProcess[] {
  if (stdout.trim().length === 0) {
    return [];
  }
  const value = JSON.parse(stdout) as unknown;
  const records = (Array.isArray(value) ? value : [value]) as WindowsProcessRecord[];
  const processes: DesktopProcess[] = [];
  for (const record of records) {
    if (typeof record.ProcessName !== "string" || typeof record.Id !== "number") {
      continue;
    }
    const name = canonicalAppName(record.ProcessName);
    if (name === undefined || !Number.isSafeInteger(record.Id)) {
      continue;
    }
    const executablePath =
      typeof record.Path === "string" ? record.Path : undefined;
    if (
      executablePath !== undefined &&
      !/(?:openai|\\windowsapps\\)/i.test(executablePath)
    ) {
      continue;
    }
    processes.push({
      name,
      ...(executablePath === undefined ? {} : { path: executablePath }),
      pid: record.Id,
    });
  }
  return processes;
}

const WINDOWS_LIST_SCRIPT = [
  "$items = Get-Process -Name Codex,ChatGPT -ErrorAction SilentlyContinue",
  "$items | Select-Object Id,ProcessName,Path | ConvertTo-Json -Compress",
].join("; ");

export function createWindowsDesktopLifecycle(
  run: CommandRunner = runCommand,
): DesktopLifecycle {
  return {
    async listRunning() {
      const result = await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        WINDOWS_LIST_SCRIPT,
      ]);
      requireSuccess(result, "Windows process inspection");
      return parseWindowsProcesses(result.stdout);
    },
    async requestGracefulQuit(processes) {
      const pids = processes.map(({ pid }) => pid).join(",");
      if (pids.length === 0) {
        return;
      }
      const script = [
        `$items = Get-Process -Id ${pids} -ErrorAction SilentlyContinue`,
        "$items | ForEach-Object { if ($_.MainWindowHandle -ne 0) { [void]$_.CloseMainWindow() } }",
      ].join("; ");
      const result = await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        script,
      ]);
      requireSuccess(result, "Windows graceful close request");
    },
  };
}

export function createDesktopLifecycle(
  platform: NodeJS.Platform = process.platform,
  run: CommandRunner = runCommand,
): DesktopLifecycle {
  if (platform === "darwin") {
    return createMacDesktopLifecycle(run);
  }
  if (platform === "win32") {
    return createWindowsDesktopLifecycle(run);
  }
  throw new Error(`Unsupported Desktop lifecycle platform: ${platform}`);
}
