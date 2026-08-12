import os from "node:os";
import path from "node:path";
import type { PathPlatform } from "../platform/path-adapter.js";

export interface StateLocation {
  readonly codexHome: string;
  readonly configDirectory: string;
  readonly stateFile: string;
}

export interface StateLocationOptions {
  readonly codexHome?: string;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: PathPlatform;
  readonly userHome?: string;
}

function nativePlatform(): PathPlatform {
  return process.platform === "win32" ? "win32" : "posix";
}

function isAbsolutePath(value: string): boolean {
  return path.posix.isAbsolute(value) || path.win32.isAbsolute(value);
}

export function resolveStateLocation(
  options: StateLocationOptions = {},
): StateLocation {
  const platform = options.platform ?? nativePlatform();
  const parser = platform === "win32" ? path.win32 : path.posix;
  const cwd = options.cwd ?? process.cwd();
  const userHome = options.userHome ?? os.homedir();
  const environment = options.env ?? process.env;

  const configuredHome =
    options.codexHome ??
    (environment.CODEX_HOME !== undefined && environment.CODEX_HOME.length > 0
      ? environment.CODEX_HOME
      : parser.join(userHome, ".codex"));
  if (configuredHome.length === 0) {
    throw new Error("Codex home must not be empty");
  }

  const codexHome = isAbsolutePath(configuredHome)
    ? configuredHome
    : parser.resolve(cwd, configuredHome);
  return {
    codexHome,
    configDirectory: parser.join(userHome, ".config", "codex-project"),
    stateFile: parser.join(codexHome, ".codex-global-state.json"),
  };
}
