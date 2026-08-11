import { readFile, stat } from "node:fs/promises";
import { createProjectCatalog, GlobalStateValidationError, type ProjectCatalog } from "../domain/model.js";
import type { JsonObject } from "../domain/json.js";
import type { StateLocation } from "./discovery.js";

export const DEFAULT_MAX_STATE_BYTES = 64 * 1024 * 1024;

export type StateReadErrorCode =
  | "EMPTY"
  | "INVALID_SCHEMA"
  | "IO"
  | "MALFORMED_JSON"
  | "NOT_FOUND"
  | "TOO_LARGE";

export class StateReadError extends Error {
  readonly code: StateReadErrorCode;
  override readonly cause: unknown;

  constructor(code: StateReadErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "StateReadError";
    this.code = code;
    this.cause = cause;
  }
}

export interface StateSnapshot {
  readonly catalog: ProjectCatalog;
  readonly location: StateLocation;
  readonly raw: JsonObject;
  readonly sourceText: string;
}

export interface ReadStateOptions {
  readonly maxBytes?: number;
}

function classifyIoError(error: unknown): StateReadError {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  ) {
    return new StateReadError("NOT_FOUND", "Codex global state file was not found", error);
  }
  return new StateReadError("IO", "Codex global state file could not be read", error);
}

export async function readStateSnapshot(
  location: StateLocation,
  options: ReadStateOptions = {},
): Promise<StateSnapshot> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_STATE_BYTES;
  let size: number;
  let sourceText: string;
  try {
    size = (await stat(location.stateFile)).size;
    if (size > maxBytes) {
      throw new StateReadError(
        "TOO_LARGE",
        `Codex global state is ${size} bytes; limit is ${maxBytes} bytes`,
      );
    }
    sourceText = await readFile(location.stateFile, "utf8");
  } catch (error) {
    if (error instanceof StateReadError) {
      throw error;
    }
    throw classifyIoError(error);
  }

  if (Buffer.byteLength(sourceText) > maxBytes) {
    throw new StateReadError(
      "TOO_LARGE",
      `Codex global state exceeds the ${maxBytes}-byte limit`,
    );
  }
  if (sourceText.trim().length === 0) {
    throw new StateReadError("EMPTY", "Codex global state file is empty");
  }

  let raw: unknown;
  try {
    raw = JSON.parse(sourceText) as unknown;
  } catch (error) {
    throw new StateReadError(
      "MALFORMED_JSON",
      "Codex global state is not valid JSON",
      error,
    );
  }

  try {
    const catalog = createProjectCatalog(raw);
    return { catalog, location, raw: catalog.raw, sourceText };
  } catch (error) {
    if (error instanceof GlobalStateValidationError) {
      throw new StateReadError(
        "INVALID_SCHEMA",
        error.message,
        error,
      );
    }
    throw error;
  }
}
