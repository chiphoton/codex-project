import os from "node:os";
import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { Command, CommanderError } from "commander";
import {
  doctor,
  formatBackups,
  formatDoctor,
  listBackups,
} from "./commands/doctor.js";
import {
  formatFolderList,
  formatProjectList,
  listProjects,
} from "./commands/list.js";
import {
  createAddPlanner,
  createFolderAddPlanner,
  createFolderPrimaryPlanner,
  createFolderRemovePlanner,
  createFolderReplacePlanner,
  createRemovePlanner,
  createRenamePlanner,
  MutationConflictError,
  type DirectoryInspection,
  type MutationServices,
} from "./domain/mutations.js";
import {
  resolveProjectSelector,
  SelectorResolutionError,
  SelectorSetResolutionError,
} from "./domain/selectors.js";
import {
  DesktopGuardError,
  type DesktopLifecycle,
} from "./platform/desktop-guard.js";
import { createDesktopLifecycle } from "./platform/desktop-lifecycle.js";
import { createPathAdapter } from "./platform/path-adapter.js";
import { resolveStateLocation } from "./state/discovery.js";
import { executeGuardedMutation } from "./state/mutation-runner.js";
import { readStateSnapshot, StateReadError } from "./state/read.js";
import {
  StateTransactionError,
  type MutationPlanner,
} from "./state/transaction.js";
import {
  detectTerminalStyle,
  type HumanFormatOptions,
} from "./terminal/style.js";

export const VERSION = "0.1.4";

export const EXIT_CODES = {
  cancelledOrConflict: 3,
  doctorUnhealthy: 4,
  operational: 5,
  success: 0,
  usage: 2,
} as const;

export interface CliRuntime {
  readonly colors?: boolean;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly hyperlinks?: boolean;
  readonly inspectDirectory?: (
    directory: string,
  ) => Promise<DirectoryInspection>;
  readonly interactive?: boolean;
  readonly lifecycle?: DesktopLifecycle;
  readonly now?: () => Date;
  readonly platform: NodeJS.Platform;
  readonly prompt?: (question: string) => Promise<string | null>;
  readonly report?: (text: string) => void;
  readonly signal?: AbortSignal;
  readonly stderr: (text: string) => void;
  readonly stdout: (text: string) => void;
  readonly userHome: string;
  readonly uuid?: () => string;
}

interface MutationCommandOptions {
  readonly dryRun?: boolean;
  readonly force?: boolean;
  readonly quit?: boolean;
  readonly wait?: boolean;
}

interface DestructiveCommandOptions extends MutationCommandOptions {
  readonly yes?: boolean;
}

interface RunMutationSettings {
  readonly confirm?: boolean;
  readonly yes?: boolean;
}

class CliExitError extends Error {
  readonly exitCode: number;

  constructor(exitCode: number) {
    super(`CLI exited with status ${exitCode}`);
    this.name = "CliExitError";
    this.exitCode = exitCode;
  }
}

function defaultRuntime(): CliRuntime {
  const terminalStyle = detectTerminalStyle({
    env: process.env,
    isTTY: process.stdout.isTTY === true,
  });
  return {
    colors: terminalStyle.colors,
    cwd: process.cwd(),
    env: process.env,
    hyperlinks: terminalStyle.hyperlinks,
    platform: process.platform,
    stderr: (text) => process.stderr.write(text),
    stdout: (text) => process.stdout.write(text),
    userHome: os.homedir(),
  };
}

function stateLocation(command: Command, runtime: CliRuntime) {
  const options = command.optsWithGlobals<{ codexHome?: string }>();
  return resolveStateLocation({
    ...(options.codexHome === undefined
      ? {}
      : { codexHome: options.codexHome }),
    cwd: runtime.cwd,
    env: runtime.env,
    platform: runtime.platform === "win32" ? "win32" : "posix",
    userHome: runtime.userHome,
  });
}

function withMutationOptions(command: Command): Command {
  return command
    .option("--dry-run", "preview without locking, backup, or write")
    .option("--force", "initialize missing known state containers")
    .option("--quit", "request a graceful Desktop quit")
    .option("--wait", "wait for Desktop to stop");
}

async function defaultInspectDirectory(
  directory: string,
): Promise<DirectoryInspection> {
  try {
    const info = await stat(directory);
    return {
      exists: true,
      identity: await realpath(directory),
      isDirectory: info.isDirectory(),
    };
  } catch {
    return { exists: false, identity: directory, isDirectory: false };
  }
}

async function defaultPrompt(question: string): Promise<string | null> {
  const { createInterface } = await import("node:readline/promises");
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await readline.question(question);
  } catch {
    return null;
  } finally {
    readline.close();
  }
}

function mutationServices(
  runtime: CliRuntime,
  paths: ReturnType<typeof createPathAdapter>,
): MutationServices {
  return {
    inspectDirectory: runtime.inspectDirectory ?? defaultInspectDirectory,
    now: () => (runtime.now ?? (() => new Date()))().getTime(),
    paths,
    uuid: runtime.uuid ?? randomUUID,
  };
}

async function runMutation(
  command: Command,
  runtime: CliRuntime,
  planner: MutationPlanner,
  settings: RunMutationSettings = {},
): Promise<void> {
  const options = command.opts<MutationCommandOptions>();
  const location = stateLocation(command, runtime);
  const lifecycle =
    runtime.lifecycle ?? createDesktopLifecycle(runtime.platform);
  const result = await executeGuardedMutation({
    beforeGuard: async () => {
      if (settings.confirm !== true || settings.yes === true) {
        return;
      }
      const interactive =
        runtime.interactive ??
        Boolean(process.stdin.isTTY && process.stdout.isTTY);
      if (!interactive) {
        throw new MutationConflictError(
          "CONFIRMATION_REQUIRED",
          "This removal requires --yes in non-interactive execution",
        );
      }
      const answer = await (runtime.prompt ?? defaultPrompt)(
        "Apply this destructive removal? [y/N]: ",
      );
      if (answer?.trim().toLowerCase() !== "y") {
        throw new DesktopGuardError("CANCELLED", "Removal cancelled");
      }
    },
    ...(runtime.now === undefined ? {} : { clock: runtime.now }),
    ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }),
    ...(options.force === undefined ? {} : { force: options.force }),
    guard: {
      interactive:
        runtime.interactive ??
        Boolean(process.stdin.isTTY && process.stdout.isTTY),
      io: {
        prompt: runtime.prompt ?? defaultPrompt,
        report: runtime.report ?? runtime.stderr,
      },
      lifecycle,
      ...(options.quit === undefined ? {} : { quit: options.quit }),
      ...(runtime.signal === undefined ? {} : { signal: runtime.signal }),
      ...(options.wait === undefined ? {} : { wait: options.wait }),
    },
    location,
    onPreview: ({ initializedSections, preview }) => {
      for (const line of preview) {
        runtime.stdout(`PREVIEW\t${line}\n`);
      }
      if (initializedSections.length > 0) {
        runtime.stdout(
          `PREVIEW\tInitialize missing sections: ${initializedSections.join(", ")}\n`,
        );
      }
    },
    planner,
    platform: runtime.platform === "win32" ? "win32" : "posix",
  });

  if (result.dryRun) {
    runtime.stdout("Dry run: no changes written.\n");
  } else if (!result.changed) {
    runtime.stdout("No changes.\n");
  } else {
    runtime.stdout(`Updated state. Backup: ${result.backupPath ?? "<none>"}\n`);
  }
}

export function createCommand(runtime: CliRuntime = defaultRuntime()): Command {
  const humanFormat: HumanFormatOptions = {
    colors: runtime.colors === true,
    hyperlinks: runtime.hyperlinks === true,
  };
  const command = new Command()
    .name("codex-project")
    .description("Manage local ChatGPT/Codex Desktop project metadata safely.")
    .version(VERSION)
    .option("--codex-home <path>", "override the Codex data directory")
    .showHelpAfterError()
    .showSuggestionAfterError();

  command.configureOutput({
    writeErr: runtime.stderr,
    writeOut: runtime.stdout,
  });

  command
    .command("list")
    .description("list local Desktop projects")
    .argument("[project...]", "exact project IDs, names, or root paths")
    .option("--all", "include hidden and stale projects")
    .option("--json", "emit structured JSON")
    .action(
      async (
        selectors: string[],
        options: { all?: boolean; json?: boolean },
        listCommand: Command,
      ) => {
        const location = stateLocation(listCommand, runtime);
        const snapshot = await readStateSnapshot(location);
        const paths = createPathAdapter({
          cwd: runtime.cwd,
          homeDirectory: runtime.userHome,
          platform: runtime.platform === "win32" ? "win32" : "posix",
        });
        const output = await listProjects(snapshot, {
          ...(options.all === undefined ? {} : { all: options.all }),
          paths,
          selectors,
        });
        runtime.stdout(
          options.json === true
            ? `${JSON.stringify(output, null, 2)}\n`
            : formatProjectList(output, humanFormat),
        );
      },
    );

  const add = withMutationOptions(
    command
      .command("add")
      .description("add or restore a local project")
      .argument("<folder...>", "one or more existing project folders")
      .option("-n, --name <name>", "project name"),
  );
  add.action(
    async (
      folders: string[],
      options: MutationCommandOptions & { name?: string },
      addCommand: Command,
    ) => {
      const paths = createPathAdapter({
        cwd: runtime.cwd,
        homeDirectory: runtime.userHome,
        platform: runtime.platform === "win32" ? "win32" : "posix",
      });
      await runMutation(
        addCommand,
        runtime,
        createAddPlanner({
          folders,
          ...(options.name === undefined ? {} : { name: options.name }),
          services: mutationServices(runtime, paths),
        }),
      );
    },
  );

  const rename = withMutationOptions(
    command
      .command("rename")
      .description("rename a visible or hidden project")
      .argument("<project>", "exact project selector")
      .argument("<new-name>", "new project name"),
  );
  rename.action(
    async (
      selector: string,
      name: string,
      _options: MutationCommandOptions,
      renameCommand: Command,
    ) => {
      const paths = createPathAdapter({
        cwd: runtime.cwd,
        homeDirectory: runtime.userHome,
        platform: runtime.platform === "win32" ? "win32" : "posix",
      });
      await runMutation(
        renameCommand,
        runtime,
        createRenamePlanner({
          name,
          selector,
          services: mutationServices(runtime, paths),
        }),
      );
    },
  );

  const folder = command
    .command("folder")
    .description("inspect or change project folders");

  folder
    .command("list")
    .description("list registered project folders")
    .argument("<project>", "exact project selector")
    .option("--json", "emit structured JSON")
    .action(
      async (
        selector: string,
        options: { json?: boolean },
        folderListCommand: Command,
      ) => {
        const location = stateLocation(folderListCommand, runtime);
        const snapshot = await readStateSnapshot(location);
        const paths = createPathAdapter({
          cwd: runtime.cwd,
          homeDirectory: runtime.userHome,
          platform: runtime.platform === "win32" ? "win32" : "posix",
        });
        const project = resolveProjectSelector(
          snapshot.catalog,
          selector,
          paths,
        ).project;
        if (project.status === "stale") {
          throw new MutationConflictError(
            "STALE_TARGET",
            `Stale project ${project.id} has no registered folders`,
          );
        }
        const inspect = runtime.inspectDirectory ?? defaultInspectDirectory;
        const folders = await Promise.all(
          project.rootPaths.map(async (folderPath, index) => ({
            exists: (await inspect(folderPath)).exists,
            path: folderPath,
            primary: index === 0,
          })),
        );
        const output = {
          folders,
          project: {
            id: project.id,
            name: project.name,
            status: project.status,
          },
          schemaVersion: 1 as const,
        };
        runtime.stdout(
          options.json === true
            ? `${JSON.stringify(output, null, 2)}\n`
            : formatFolderList(output, humanFormat),
        );
      },
    );

  const folderAdd = withMutationOptions(
    folder
      .command("add")
      .description("append folders to a project")
      .argument("<project>", "exact project selector")
      .argument("<folder...>", "existing folders"),
  );
  folderAdd.action(
    async (
      selector: string,
      folders: string[],
      _options: MutationCommandOptions,
      folderAddCommand: Command,
    ) => {
      const paths = createPathAdapter({
        cwd: runtime.cwd,
        homeDirectory: runtime.userHome,
        platform: runtime.platform === "win32" ? "win32" : "posix",
      });
      await runMutation(
        folderAddCommand,
        runtime,
        createFolderAddPlanner({
          folders,
          selector,
          services: mutationServices(runtime, paths),
        }),
      );
    },
  );

  const folderRemove = withMutationOptions(
    folder
      .command("remove")
      .description("remove registered folders from a project")
      .argument("<project>", "exact project selector")
      .argument("<folder...>", "registered folders"),
  );
  folderRemove.action(
    async (
      selector: string,
      folders: string[],
      _options: MutationCommandOptions,
      folderRemoveCommand: Command,
    ) => {
      const paths = createPathAdapter({
        cwd: runtime.cwd,
        homeDirectory: runtime.userHome,
        platform: runtime.platform === "win32" ? "win32" : "posix",
      });
      await runMutation(
        folderRemoveCommand,
        runtime,
        createFolderRemovePlanner({
          folders,
          selector,
          services: mutationServices(runtime, paths),
        }),
      );
    },
  );

  const folderReplace = withMutationOptions(
    folder
      .command("replace")
      .description("replace one registered folder")
      .argument("<project>", "exact project selector")
      .argument("<old-folder>", "registered folder")
      .argument("<new-folder>", "existing replacement folder"),
  );
  folderReplace.action(
    async (
      selector: string,
      oldFolder: string,
      newFolder: string,
      _options: MutationCommandOptions,
      folderReplaceCommand: Command,
    ) => {
      const paths = createPathAdapter({
        cwd: runtime.cwd,
        homeDirectory: runtime.userHome,
        platform: runtime.platform === "win32" ? "win32" : "posix",
      });
      await runMutation(
        folderReplaceCommand,
        runtime,
        createFolderReplacePlanner({
          newFolder,
          oldFolder,
          selector,
          services: mutationServices(runtime, paths),
        }),
      );
    },
  );

  const folderPrimary = withMutationOptions(
    folder
      .command("primary")
      .description("make a registered folder primary")
      .argument("<project>", "exact project selector")
      .argument("<folder>", "registered folder"),
  );
  folderPrimary.action(
    async (
      selector: string,
      folderPath: string,
      _options: MutationCommandOptions,
      folderPrimaryCommand: Command,
    ) => {
      const paths = createPathAdapter({
        cwd: runtime.cwd,
        homeDirectory: runtime.userHome,
        platform: runtime.platform === "win32" ? "win32" : "posix",
      });
      await runMutation(
        folderPrimaryCommand,
        runtime,
        createFolderPrimaryPlanner({
          folder: folderPath,
          selector,
          services: mutationServices(runtime, paths),
        }),
      );
    },
  );

  const remove = withMutationOptions(
    command
      .command("remove")
      .description("hide or deep-remove local projects")
      .argument("[project...]", "exact project selectors")
      .option("--selected", "target the selected local project")
      .option("-a, --all", "target all visible projects")
      .option("--deep", "remove project state and make sessions projectless")
      .option("--yes", "confirm destructive or all-project removal"),
  );
  remove.action(
    async (
      selectors: string[],
      options: DestructiveCommandOptions & {
        all?: boolean;
        deep?: boolean;
        selected?: boolean;
      },
      removeCommand: Command,
    ) => {
      const paths = createPathAdapter({
        cwd: runtime.cwd,
        homeDirectory: runtime.userHome,
        platform: runtime.platform === "win32" ? "win32" : "posix",
      });
      await runMutation(
        removeCommand,
        runtime,
        createRemovePlanner({
          ...(options.all === undefined ? {} : { all: options.all }),
          ...(options.deep === undefined ? {} : { deep: options.deep }),
          ...(options.selected === undefined
            ? {}
            : { selected: options.selected }),
          selectors,
          services: mutationServices(runtime, paths),
        }),
        {
          confirm: options.deep === true || options.all === true,
          ...(options.yes === undefined ? {} : { yes: options.yes }),
        },
      );
    },
  );

  const doctorCommand = command
    .command("doctor")
    .description("inspect global state and project relationships")
    .argument("[project...]", "exact project IDs, names, or root paths")
    .option("--json", "emit structured JSON")
    .option("--verbose", "include healthy informational findings");

  doctorCommand.action(
      async (
        selectors: string[],
        options: { json?: boolean; verbose?: boolean },
        invokedDoctorCommand: Command,
      ) => {
        const location = stateLocation(invokedDoctorCommand, runtime);
        const paths = createPathAdapter({
          cwd: runtime.cwd,
          homeDirectory: runtime.userHome,
          platform: runtime.platform === "win32" ? "win32" : "posix",
        });
        const output = await doctor(location, {
          ...(runtime.inspectDirectory === undefined
            ? {}
            : { inspectDirectory: runtime.inspectDirectory }),
          paths,
          selectors,
          ...(options.verbose === undefined
            ? {}
            : { verbose: options.verbose }),
        });
        runtime.stdout(
          options.json === true
            ? `${JSON.stringify(output, null, 2)}\n`
            : formatDoctor(output, humanFormat),
        );
        if (!output.healthy) {
          throw new CliExitError(EXIT_CODES.doctorUnhealthy);
        }
      },
    );

  doctorCommand
    .command("backups")
    .description("list timestamped full-state backups")
    .option("--json", "emit structured JSON")
    .action(async (_options: { json?: boolean }, backupsCommand: Command) => {
      const options = backupsCommand.optsWithGlobals<{ json?: boolean }>();
      const output = await listBackups(stateLocation(backupsCommand, runtime));
      runtime.stdout(
        options.json === true
          ? `${JSON.stringify(output, null, 2)}\n`
          : formatBackups(output, humanFormat),
      );
    });

  command.action(() => command.outputHelp());
  return command;
}

function exitCodeFor(error: unknown): number {
  if (error instanceof CliExitError) {
    return error.exitCode;
  }
  if (error instanceof CommanderError) {
    return error.exitCode === 0 ? EXIT_CODES.success : EXIT_CODES.usage;
  }
  if (
    error instanceof SelectorResolutionError ||
    error instanceof SelectorSetResolutionError
  ) {
    return EXIT_CODES.cancelledOrConflict;
  }
  if (
    error instanceof MutationConflictError ||
    error instanceof DesktopGuardError
  ) {
    return EXIT_CODES.cancelledOrConflict;
  }
  if (error instanceof StateTransactionError) {
    return error.code === "MISSING_SECTIONS"
      ? EXIT_CODES.cancelledOrConflict
      : EXIT_CODES.operational;
  }
  if (error instanceof StateReadError) {
    return EXIT_CODES.operational;
  }
  return EXIT_CODES.operational;
}

export async function runCli(
  argv: readonly string[] = process.argv.slice(2),
  runtime: CliRuntime = defaultRuntime(),
): Promise<number> {
  const command = createCommand(runtime);
  const overrideExit = (current: Command): void => {
    current.exitOverride();
    for (const child of current.commands) {
      overrideExit(child);
    }
  };
  overrideExit(command);
  try {
    await command.parseAsync([...argv], { from: "user" });
    return EXIT_CODES.success;
  } catch (error) {
    const exitCode = exitCodeFor(error);
    if (
      !(error instanceof CommanderError) &&
      !(error instanceof CliExitError) &&
      error instanceof Error
    ) {
      runtime.stderr(`${error.message}\n`);
    }
    return exitCode;
  }
}
