import path from "node:path";

export type PathPlatform = "posix" | "win32";

export interface PathAdapterOptions {
  readonly cwd: string;
  readonly homeDirectory?: string;
  readonly platform: PathPlatform;
}

export interface PathAdapter {
  readonly platform: PathPlatform;
  readonly cwd: string;
  readonly homeDirectory: string | undefined;
  basename(value: string): string;
  isPathSelector(value: string): boolean;
  normalize(value: string): string;
  comparisonKey(value: string): string;
  equals(left: string, right: string): boolean;
}

function removeTrailingSeparators(
  value: string,
  parser: typeof path.posix | typeof path.win32,
): string {
  const root = Math.max(
    parser.parse(value).root.length,
    path.posix.parse(value).root.length,
    path.win32.parse(value).root.length,
  );
  let end = value.length;
  while (
    end > root &&
    (value[end - 1] === "/" || value[end - 1] === "\\")
  ) {
    end -= 1;
  }
  return value.slice(0, end);
}

function expandHome(
  value: string,
  parser: typeof path.posix | typeof path.win32,
  platform: PathPlatform,
  homeDirectory: string | undefined,
): string {
  const prefixes = platform === "win32" ? ["~/", "~\\"] : ["~/"];
  const prefix = prefixes.find((candidate) => value.startsWith(candidate));
  if (prefix === undefined) {
    return value;
  }
  if (homeDirectory === undefined || homeDirectory.length === 0) {
    throw new Error(`Cannot expand ${JSON.stringify(value)} without a home directory`);
  }
  return parser.join(homeDirectory, value.slice(prefix.length));
}

export function createPathAdapter(options: PathAdapterOptions): PathAdapter {
  const parser = options.platform === "win32" ? path.win32 : path.posix;
  const normalizedCwd = removeTrailingSeparators(
    parser.resolve(options.cwd),
    parser,
  );

  const normalize = (value: string): string => {
    const expanded = expandHome(
      value,
      parser,
      options.platform,
      options.homeDirectory,
    );
    const normalized = path.posix.isAbsolute(expanded) || path.win32.isAbsolute(expanded)
      ? parser.normalize(expanded)
      : parser.resolve(normalizedCwd, expanded);
    return removeTrailingSeparators(normalized, parser);
  };

  const isPathSelector = (value: string): boolean => {
    if (
      value.startsWith("./") ||
      value.startsWith("../") ||
      value.startsWith("~/")
    ) {
      return true;
    }

    if (options.platform === "win32") {
      return (
        value.startsWith(".\\") ||
        value.startsWith("..\\") ||
        value.startsWith("~\\") ||
        /^[A-Za-z]:/.test(value) ||
        parser.isAbsolute(value) ||
        value.includes("/") ||
        value.includes("\\")
      );
    }

    return parser.isAbsolute(value) || value.includes("/");
  };

  const comparisonKey = (value: string): string => {
    const normalized = normalize(value);
    return options.platform === "win32" ? normalized.toLowerCase() : normalized;
  };

  return {
    platform: options.platform,
    cwd: normalizedCwd,
    homeDirectory: options.homeDirectory,
    basename: (value) => parser.basename(normalize(value)),
    isPathSelector,
    normalize,
    comparisonKey,
    equals: (left, right) => comparisonKey(left) === comparisonKey(right),
  };
}
