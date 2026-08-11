import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const outputDirectory = path.join(projectRoot, "build");
mkdirSync(outputDirectory, { recursive: true });

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const forwardedArguments = process.argv.slice(2);
const hasExplicitCache = forwardedArguments.some(
  (argument) => argument === "--cache" || argument.startsWith("--cache="),
);
const result = spawnSync(
  npmCommand,
  [
    "pack",
    "--pack-destination",
    outputDirectory,
    ...(hasExplicitCache
      ? []
      : ["--cache", path.join(outputDirectory, ".npm-cache")]),
    ...forwardedArguments,
  ],
  {
    cwd: projectRoot,
    stdio: "inherit",
  },
);

if (result.error !== undefined) {
  throw result.error;
}
process.exitCode = result.status ?? 1;
