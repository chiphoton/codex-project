import {
  constants as fsConstants,
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { JsonObject, JsonValue } from "../domain/json.js";
import { createProjectCatalog, type ProjectCatalog } from "../domain/model.js";
import type { PathPlatform } from "../platform/path-adapter.js";
import type { StateLocation } from "./discovery.js";
import { readStateSnapshot } from "./read.js";

const REQUIRED_CONTAINERS = {
  "local-projects": "object",
  "pinned-project-ids": "array",
  "project-order": "array",
  "projectless-thread-ids": "array",
  "sidebar-project-thread-orders": "object",
  "thread-project-assignments": "object",
} as const;

export type RequiredStateSection = keyof typeof REQUIRED_CONTAINERS;

export type TransactionBoundary =
  | "after-backup"
  | "after-lock"
  | "after-plan"
  | "after-post-validate"
  | "after-read"
  | "after-replace"
  | "after-temp-sync"
  | "after-temp-write"
  | "before-backup"
  | "before-post-validate"
  | "before-replace"
  | "before-temp-sync"
  | "before-temp-write";

export interface MutationContext {
  readonly catalog: ProjectCatalog;
  readonly initializedSections: readonly RequiredStateSection[];
  readonly state: JsonObject;
}

export interface MutationPlan {
  readonly nextState: JsonObject;
  readonly preview: readonly string[];
}

export type MutationPlanner = (
  context: MutationContext,
) => MutationPlan | Promise<MutationPlan>;

export interface StateTransactionOptions {
  readonly clock?: () => Date;
  readonly force?: boolean;
  readonly hook?: (boundary: TransactionBoundary) => Promise<void> | void;
  readonly location: StateLocation;
  readonly lockRetryMs?: number;
  readonly lockTimeoutMs?: number;
  readonly planner: MutationPlanner;
  readonly platform?: PathPlatform;
}

export interface StatePreviewOptions {
  readonly force?: boolean;
  readonly location: StateLocation;
  readonly planner: MutationPlanner;
}

export interface StateTransactionResult {
  readonly backupPath?: string;
  readonly changed: boolean;
  readonly initializedSections: readonly RequiredStateSection[];
  readonly preview: readonly string[];
}

export type StateTransactionErrorCode =
  | "INVALID_PLAN"
  | "LOCKED"
  | "MISSING_SECTIONS"
  | "OPERATIONAL"
  | "ROLLBACK_FAILED"
  | "SYMLINK_STATE"
  | "UNSAFE_STATE";

export class StateTransactionError extends Error {
  readonly code: StateTransactionErrorCode;
  override readonly cause: unknown;
  readonly missingSections: readonly RequiredStateSection[];

  constructor(
    code: StateTransactionErrorCode,
    message: string,
    options: {
      cause?: unknown;
      missingSections?: readonly RequiredStateSection[];
    } = {},
  ) {
    super(message);
    this.name = "StateTransactionError";
    this.code = code;
    this.cause = options.cause;
    this.missingSections = options.missingSections ?? [];
  }
}

interface AcquiredLock {
  release(): Promise<void>;
}

function nativePlatform(): PathPlatform {
  return process.platform === "win32" ? "win32" : "posix";
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

async function acquireLock(
  stateFile: string,
  timeoutMs: number,
  retryMs: number,
): Promise<AcquiredLock> {
  const lockDirectory = `${stateFile}.codex-project.lock`;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    try {
      await mkdir(lockDirectory, { mode: 0o700 });
      try {
        await writeFile(
          path.join(lockDirectory, "owner.json"),
          `${JSON.stringify({
            acquiredAt: new Date().toISOString(),
            hostname: os.hostname(),
            pid: process.pid,
          })}\n`,
          { encoding: "utf8", flag: "wx", mode: 0o600 },
        );
      } catch (error) {
        await rm(lockDirectory, { force: true, recursive: true });
        throw error;
      }
      return {
        release: () => rm(lockDirectory, { force: true, recursive: true }),
      };
    } catch (error) {
      if (!isCode(error, "EEXIST")) {
        throw new StateTransactionError(
          "OPERATIONAL",
          "Could not acquire the state-file lock",
          { cause: error },
        );
      }
      if (await lockHasDeadLocalOwner(lockDirectory)) {
        try {
          await rm(lockDirectory, { recursive: true });
        } catch (removeError) {
          if (!isCode(removeError, "ENOENT")) {
            throw new StateTransactionError(
              "OPERATIONAL",
              "Could not reclaim a lock owned by a dead local process",
              { cause: removeError },
            );
          }
        }
        continue;
      }
      if (Date.now() >= deadline) {
        throw new StateTransactionError(
          "LOCKED",
          `State file is locked by another codex-project process: ${lockDirectory}`,
          { cause: error },
        );
      }
      await delay(retryMs);
    }
  }
}

async function lockHasDeadLocalOwner(lockDirectory: string): Promise<boolean> {
  try {
    const owner = JSON.parse(
      await readFile(path.join(lockDirectory, "owner.json"), "utf8"),
    ) as { hostname?: unknown; pid?: unknown };
    if (
      owner.hostname !== os.hostname() ||
      typeof owner.pid !== "number" ||
      !Number.isSafeInteger(owner.pid) ||
      owner.pid <= 0 ||
      owner.pid === process.pid
    ) {
      return false;
    }
    try {
      process.kill(owner.pid, 0);
      return false;
    } catch (error) {
      return isCode(error, "ESRCH");
    }
  } catch {
    return false;
  }
}

function emptyContainer(section: RequiredStateSection): JsonValue {
  return REQUIRED_CONTAINERS[section] === "array" ? [] : {};
}

function prepareMutationState(
  raw: JsonObject,
  force: boolean,
): {
  catalog: ProjectCatalog;
  initializedSections: readonly RequiredStateSection[];
  state: JsonObject;
} {
  const missingSections = (
    Object.keys(REQUIRED_CONTAINERS) as RequiredStateSection[]
  ).filter((section) => !Object.hasOwn(raw, section));
  if (missingSections.length > 0 && !force) {
    throw new StateTransactionError(
      "MISSING_SECTIONS",
      `Mutation requires known state sections: ${missingSections.join(", ")}`,
      { missingSections },
    );
  }

  const state = structuredClone(raw) as JsonObject;
  for (const section of missingSections) {
    state[section] = emptyContainer(section);
  }
  return {
    catalog: createProjectCatalog(state),
    initializedSections: missingSections,
    state,
  };
}

function semanticIdKey(value: string): string {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : value;
}

function assertMutationSafe(catalog: ProjectCatalog): void {
  const storedIds = new Set<string>();
  for (const project of catalog.projects) {
    if (project.status === "stale") {
      continue;
    }
    if (project.recordKey !== project.id) {
      throw new StateTransactionError(
        "UNSAFE_STATE",
        `Project object key ${project.recordKey} does not equal project.id ${project.id}`,
      );
    }
    const key = semanticIdKey(project.id);
    if (storedIds.has(key)) {
      throw new StateTransactionError(
        "UNSAFE_STATE",
        `Project ID appears in more than one visible or hidden record: ${project.id}`,
      );
    }
    storedIds.add(key);
    if (project.project.updatedAt < project.project.createdAt) {
      throw new StateTransactionError(
        "UNSAFE_STATE",
        `Project ${project.id} has updatedAt before createdAt`,
      );
    }
  }
}

function pad(value: number, width: number): string {
  return value.toString().padStart(width, "0");
}

function backupTimestamp(date: Date): string {
  return [
    pad(date.getFullYear(), 4),
    pad(date.getMonth() + 1, 2),
    pad(date.getDate(), 2),
    "_",
    pad(date.getHours(), 2),
    pad(date.getMinutes(), 2),
    pad(date.getSeconds(), 2),
    "_",
    pad(date.getMilliseconds(), 3),
  ].join("");
}

async function syncFile(filePath: string): Promise<void> {
  const handle = await open(filePath, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function createBackup(
  stateFile: string,
  clock: () => Date,
): Promise<string> {
  const baseTime = clock().getTime();
  for (let offset = 0; offset < 1_000; offset += 1) {
    const backupPath = `${stateFile}.backups-${backupTimestamp(
      new Date(baseTime + offset),
    )}.json`;
    try {
      await copyFile(stateFile, backupPath, fsConstants.COPYFILE_EXCL);
      await syncFile(backupPath);
      return backupPath;
    } catch (error) {
      if (isCode(error, "EEXIST")) {
        continue;
      }
      throw error;
    }
  }
  throw new StateTransactionError(
    "OPERATIONAL",
    "Could not allocate a collision-free timestamped backup name",
  );
}

function temporaryPath(stateFile: string): string {
  return path.join(
    path.dirname(stateFile),
    `.${path.basename(stateFile)}.${process.pid}.${randomUUID()}.tmp`,
  );
}

function isTransientWindowsRenameError(error: unknown): boolean {
  return ["EACCES", "EBUSY", "EPERM"].some((code) => isCode(error, code));
}

async function replaceFile(
  source: string,
  destination: string,
  platform: PathPlatform,
): Promise<void> {
  const deadline = Date.now() + 750;
  for (;;) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      if (
        platform !== "win32" ||
        !isTransientWindowsRenameError(error) ||
        Date.now() >= deadline
      ) {
        throw error;
      }
      await delay(25);
    }
  }
}

async function syncDirectory(
  directory: string,
  platform: PathPlatform,
): Promise<void> {
  if (platform === "win32") {
    return;
  }
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeTemporaryState(
  stateFile: string,
  contents: string,
  mode: number,
): Promise<string> {
  const target = temporaryPath(stateFile);
  const handle = await open(target, "wx", mode & 0o777);
  try {
    await handle.writeFile(contents, "utf8");
  } finally {
    await handle.close();
  }
  return target;
}

async function restoreOriginal(
  stateFile: string,
  sourceText: string,
  mode: number,
  platform: PathPlatform,
): Promise<void> {
  const rollbackPath = await writeTemporaryState(stateFile, sourceText, mode);
  try {
    await syncFile(rollbackPath);
    await replaceFile(rollbackPath, stateFile, platform);
    await syncDirectory(path.dirname(stateFile), platform);
  } finally {
    await rm(rollbackPath, { force: true });
  }
}

export async function previewStateTransaction(
  options: StatePreviewOptions,
): Promise<StateTransactionResult> {
  const snapshot = await readStateSnapshot(options.location);
  const prepared = prepareMutationState(snapshot.raw, options.force ?? false);
  assertMutationSafe(prepared.catalog);
  const plan = await options.planner(prepared);
  const plannedCatalog = createProjectCatalog(plan.nextState);
  assertMutationSafe(plannedCatalog);
  prepareMutationState(plannedCatalog.raw, false);
  return {
    changed: !isDeepStrictEqual(snapshot.raw, plan.nextState),
    initializedSections: prepared.initializedSections,
    preview: plan.preview,
  };
}

export async function commitStateTransaction(
  options: StateTransactionOptions,
): Promise<StateTransactionResult> {
  const platform = options.platform ?? nativePlatform();
  const stateStat = await lstat(options.location.stateFile);
  if (stateStat.isSymbolicLink()) {
    throw new StateTransactionError(
      "SYMLINK_STATE",
      "Refusing to mutate a symbolic-link global state file",
    );
  }

  const lock = await acquireLock(
    options.location.stateFile,
    options.lockTimeoutMs ?? 5_000,
    options.lockRetryMs ?? 50,
  );
  let backupPath: string | undefined;
  let temporaryStatePath: string | undefined;
  let replaced = false;
  let sourceText: string | undefined;

  try {
    await options.hook?.("after-lock");
    const snapshot = await readStateSnapshot(options.location);
    sourceText = snapshot.sourceText;
    await options.hook?.("after-read");

    const prepared = prepareMutationState(snapshot.raw, options.force ?? false);
    assertMutationSafe(prepared.catalog);
    const plan = await options.planner(prepared);
    const plannedCatalog = createProjectCatalog(plan.nextState);
    assertMutationSafe(plannedCatalog);
    prepareMutationState(plannedCatalog.raw, false);
    await options.hook?.("after-plan");

    if (isDeepStrictEqual(snapshot.raw, plan.nextState)) {
      return {
        changed: false,
        initializedSections: prepared.initializedSections,
        preview: plan.preview,
      };
    }

    const installedText = `${JSON.stringify(plan.nextState, null, 2)}\n`;
    await options.hook?.("before-backup");
    backupPath = await createBackup(
      options.location.stateFile,
      options.clock ?? (() => new Date()),
    );
    await options.hook?.("after-backup");

    await options.hook?.("before-temp-write");
    temporaryStatePath = await writeTemporaryState(
      options.location.stateFile,
      installedText,
      stateStat.mode,
    );
    await options.hook?.("after-temp-write");
    await options.hook?.("before-temp-sync");
    await syncFile(temporaryStatePath);
    await options.hook?.("after-temp-sync");
    await options.hook?.("before-replace");
    await replaceFile(temporaryStatePath, options.location.stateFile, platform);
    temporaryStatePath = undefined;
    replaced = true;
    await syncDirectory(path.dirname(options.location.stateFile), platform);
    await options.hook?.("after-replace");

    await options.hook?.("before-post-validate");
    const installed = await readStateSnapshot(options.location);
    if (!isDeepStrictEqual(installed.raw, plan.nextState)) {
      throw new StateTransactionError(
        "INVALID_PLAN",
        "Installed state does not equal the validated mutation plan",
      );
    }
    await options.hook?.("after-post-validate");

    return {
      backupPath,
      changed: true,
      initializedSections: prepared.initializedSections,
      preview: plan.preview,
    };
  } catch (error) {
    if (replaced && sourceText !== undefined) {
      try {
        await restoreOriginal(
          options.location.stateFile,
          sourceText,
          stateStat.mode,
          platform,
        );
      } catch (rollbackError) {
        throw new StateTransactionError(
          "ROLLBACK_FAILED",
          "Mutation failed after replacement and the original could not be restored",
          { cause: { mutationError: error, rollbackError } },
        );
      }
    }
    if (backupPath !== undefined) {
      await rm(backupPath, { force: true });
    }
    throw error;
  } finally {
    if (temporaryStatePath !== undefined) {
      await rm(temporaryStatePath, { force: true });
    }
    await lock.release();
  }
}
