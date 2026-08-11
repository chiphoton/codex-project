export interface DesktopProcess {
  readonly name: string;
  readonly path?: string;
  readonly pid: number;
}

export interface DesktopLifecycle {
  listRunning(): Promise<readonly DesktopProcess[]>;
  requestGracefulQuit(
    processes: readonly DesktopProcess[],
  ): Promise<void>;
}

export interface DesktopGuardIo {
  prompt(question: string): Promise<string | null>;
  report(message: string): void;
}

export type DesktopGuardAction = "already-stopped" | "quit" | "wait";

export interface DesktopGuardResult {
  readonly action: DesktopGuardAction;
}

export interface DesktopGuardOptions {
  readonly interactive: boolean;
  readonly io?: DesktopGuardIo;
  readonly lifecycle: DesktopLifecycle;
  readonly now?: () => number;
  readonly pollIntervalMs?: number;
  readonly quit?: boolean;
  readonly quitTimeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly statusIntervalMs?: number;
  readonly wait?: boolean;
}

export type DesktopGuardErrorCode =
  | "CANCELLED"
  | "INVALID_OPTIONS"
  | "RUNNING"
  | "STILL_RUNNING";

export class DesktopGuardError extends Error {
  readonly code: DesktopGuardErrorCode;
  readonly processes: readonly DesktopProcess[];

  constructor(
    code: DesktopGuardErrorCode,
    message: string,
    processes: readonly DesktopProcess[] = [],
  ) {
    super(message);
    this.name = "DesktopGuardError";
    this.code = code;
    this.processes = processes;
  }
}

const PROMPT =
  "Codex Desktop is running: [y] quit now, [w] wait for you to close it, [n] cancel: ";

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitUntilStopped(
  options: DesktopGuardOptions,
  deadline: number | undefined,
): Promise<void> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const statusIntervalMs = options.statusIntervalMs ?? 5_000;
  let nextStatusAt = now() + statusIntervalMs;

  for (;;) {
    if (options.signal?.aborted) {
      throw new DesktopGuardError("CANCELLED", "Desktop wait was cancelled");
    }
    await sleep(pollIntervalMs);
    const processes = await options.lifecycle.listRunning();
    if (processes.length === 0) {
      return;
    }
    const currentTime = now();
    if (currentTime >= nextStatusAt) {
      options.io?.report(
        `Still waiting for Codex Desktop (${processes.map(({ pid }) => pid).join(", ")})`,
      );
      nextStatusAt = currentTime + statusIntervalMs;
    }
    if (deadline !== undefined && currentTime >= deadline) {
      throw new DesktopGuardError(
        "STILL_RUNNING",
        "Codex Desktop did not exit after a graceful quit request",
        processes,
      );
    }
  }
}

export async function satisfyDesktopGuard(
  options: DesktopGuardOptions,
): Promise<DesktopGuardResult> {
  if (options.quit === true && options.wait === true) {
    throw new DesktopGuardError(
      "INVALID_OPTIONS",
      "--quit and --wait cannot be used together",
    );
  }

  const processes = await options.lifecycle.listRunning();
  if (processes.length === 0) {
    return { action: "already-stopped" };
  }

  let action: "quit" | "wait";
  if (options.quit === true) {
    action = "quit";
  } else if (options.wait === true) {
    action = "wait";
  } else if (!options.interactive) {
    throw new DesktopGuardError(
      "RUNNING",
      "Codex Desktop is running; use --quit or --wait",
      processes,
    );
  } else {
    if (options.io === undefined) {
      throw new DesktopGuardError(
        "INVALID_OPTIONS",
        "Interactive Desktop guard requires a prompt interface",
        processes,
      );
    }
    const answer = (await options.io.prompt(PROMPT))?.trim().toLowerCase();
    if (answer === "y") {
      action = "quit";
    } else if (answer === "w") {
      action = "wait";
    } else {
      throw new DesktopGuardError(
        "CANCELLED",
        "Mutation cancelled while Codex Desktop is running",
        processes,
      );
    }
  }

  if (action === "quit") {
    await options.lifecycle.requestGracefulQuit(processes);
    const now = options.now ?? Date.now;
    try {
      await waitUntilStopped(options, now() + (options.quitTimeoutMs ?? 10_000));
    } catch (error) {
      if (
        !(error instanceof DesktopGuardError) ||
        error.code !== "STILL_RUNNING" ||
        !options.interactive ||
        options.io === undefined
      ) {
        throw error;
      }
      const answer = (
        await options.io.prompt(
          "Codex Desktop is still running: [w] wait for it to close, [n] cancel: ",
        )
      )
        ?.trim()
        .toLowerCase();
      if (answer !== "w") {
        throw new DesktopGuardError(
          "CANCELLED",
          "Mutation cancelled because Codex Desktop is still running",
          error.processes,
        );
      }
      await waitUntilStopped(options, undefined);
    }
    return { action };
  }

  await waitUntilStopped(options, undefined);
  return { action };
}
