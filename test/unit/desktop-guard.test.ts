import { describe, expect, it } from "vitest";
import {
  DesktopGuardError,
  satisfyDesktopGuard,
  type DesktopLifecycle,
  type DesktopProcess,
} from "../../src/platform/desktop-guard.js";

const runningProcess: DesktopProcess = { name: "Codex", pid: 42 };

describe("Desktop lifecycle guard", () => {
  it("proceeds immediately when no relevant Desktop process is running", async () => {
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => [],
      requestGracefulQuit: async () => {
        throw new Error("quit must not be requested");
      },
    };

    await expect(
      satisfyDesktopGuard({ interactive: false, lifecycle }),
    ).resolves.toEqual({ action: "already-stopped" });
  });

  it("fails non-interactively without an explicit quit or wait policy", async () => {
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => [runningProcess],
      requestGracefulQuit: async () => undefined,
    };

    await expect(
      satisfyDesktopGuard({ interactive: false, lifecycle }),
    ).rejects.toMatchObject({ code: "RUNNING" });
  });

  it("requests a graceful quit for interactive y and verifies exit", async () => {
    let running = true;
    let quitRequested = false;
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => (running ? [runningProcess] : []),
      requestGracefulQuit: async () => {
        quitRequested = true;
        running = false;
      },
    };

    await expect(
      satisfyDesktopGuard({
        interactive: true,
        io: { prompt: async () => "y", report: () => undefined },
        lifecycle,
        sleep: async () => undefined,
      }),
    ).resolves.toEqual({ action: "quit" });
    expect(quitRequested).toBe(true);
  });

  it("waits, reports periodic status, and proceeds after exit", async () => {
    let checks = 0;
    let currentTime = 0;
    const reports: string[] = [];
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => {
        checks += 1;
        return checks < 4 ? [runningProcess] : [];
      },
      requestGracefulQuit: async () => {
        throw new Error("wait must not request quit");
      },
    };

    await expect(
      satisfyDesktopGuard({
        interactive: false,
        io: { prompt: async () => null, report: (message) => reports.push(message) },
        lifecycle,
        now: () => currentTime,
        pollIntervalMs: 5,
        sleep: async (milliseconds) => {
          currentTime += milliseconds;
        },
        statusIntervalMs: 5,
        wait: true,
      }),
    ).resolves.toEqual({ action: "wait" });
    expect(reports).toEqual([
      "Still waiting for Codex Desktop (42)",
      "Still waiting for Codex Desktop (42)",
    ]);
  });

  it.each(["n", "", null] as const)(
    "cancels without requesting quit for answer %s",
    async (answer) => {
      let quitRequested = false;
      const lifecycle: DesktopLifecycle = {
        listRunning: async () => [runningProcess],
        requestGracefulQuit: async () => {
          quitRequested = true;
        },
      };

      await expect(
        satisfyDesktopGuard({
          interactive: true,
          io: { prompt: async () => answer, report: () => undefined },
          lifecycle,
        }),
      ).rejects.toMatchObject({ code: "CANCELLED" });
      expect(quitRequested).toBe(false);
    },
  );

  it("cancels a wait through an abort signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => [runningProcess],
      requestGracefulQuit: async () => undefined,
    };

    await expect(
      satisfyDesktopGuard({
        interactive: false,
        lifecycle,
        signal: controller.signal,
        wait: true,
      }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
  });

  it("rejects conflicting lifecycle policies", async () => {
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => [runningProcess],
      requestGracefulQuit: async () => undefined,
    };

    await expect(
      satisfyDesktopGuard({
        interactive: false,
        lifecycle,
        quit: true,
        wait: true,
      }),
    ).rejects.toBeInstanceOf(DesktopGuardError);
  });

  it("fails if graceful quit leaves a relevant process running", async () => {
    let currentTime = 0;
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => [runningProcess],
      requestGracefulQuit: async () => undefined,
    };

    await expect(
      satisfyDesktopGuard({
        interactive: false,
        lifecycle,
        now: () => currentTime,
        pollIntervalMs: 10,
        quit: true,
        quitTimeoutMs: 10,
        sleep: async (milliseconds) => {
          currentTime += milliseconds;
        },
      }),
    ).rejects.toMatchObject({ code: "STILL_RUNNING" });
  });

  it("offers interactive wait after a graceful quit cannot close Desktop", async () => {
    let checks = 0;
    let currentTime = 0;
    const answers = ["y", "w"];
    const lifecycle: DesktopLifecycle = {
      listRunning: async () => {
        checks += 1;
        return checks < 3 ? [runningProcess] : [];
      },
      requestGracefulQuit: async () => undefined,
    };

    await expect(
      satisfyDesktopGuard({
        interactive: true,
        io: {
          prompt: async () => answers.shift() ?? null,
          report: () => undefined,
        },
        lifecycle,
        now: () => currentTime,
        pollIntervalMs: 10,
        quitTimeoutMs: 10,
        sleep: async (milliseconds) => {
          currentTime += milliseconds;
        },
      }),
    ).resolves.toEqual({ action: "quit" });
  });
});
