import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../src/domain/json.js";
import { createProjectCatalog } from "../../src/domain/model.js";
import {
  createAddPlanner,
  createFolderAddPlanner,
  createFolderPrimaryPlanner,
  createFolderRemovePlanner,
  createFolderReplacePlanner,
  createRemovePlanner,
  createRenamePlanner,
} from "../../src/domain/mutations.js";
import { createPathAdapter } from "../../src/platform/path-adapter.js";
import { readFixture } from "../helpers/fixtures.js";

const paths = createPathAdapter({
  cwd: "/Users/example/work",
  homeDirectory: "/Users/example",
  platform: "posix",
});

describe("add mutation planner", () => {
  it("adds normalized folders as one project and preserves unrelated state", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createAddPlanner({
      folders: ["./new-project", "../shared-assets"],
      name: "New Project",
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000100000,
        paths,
        uuid: () => "77777777-7777-4777-8777-777777777777",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const localProjects = plan.nextState["local-projects"] as JsonObject;

    expect(localProjects["77777777-7777-4777-8777-777777777777"]).toEqual({
      createdAt: 1770000100000,
      id: "77777777-7777-4777-8777-777777777777",
      name: "New Project",
      rootPaths: [
        "/Users/example/work/new-project",
        "/Users/example/shared-assets",
      ],
      updatedAt: 1770000100000,
    });
    expect((plan.nextState["project-order"] as string[])[0]).toBe(
      "77777777-7777-4777-8777-777777777777",
    );
    expect(plan.nextState["future-top-level"]).toEqual(raw["future-top-level"]);
    expect(raw["local-projects"]).not.toHaveProperty(
      "77777777-7777-4777-8777-777777777777",
    );
  });

  it("uses one generated ID across preview and locked recomputation", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    let uuidCalls = 0;
    const planner = createAddPlanner({
      folders: ["./new-project"],
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000100000,
        paths,
        uuid: () => {
          uuidCalls += 1;
          return `generated-${uuidCalls}`;
        },
      },
    });
    const context = {
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    };

    const preview = await planner(context);
    const committed = await planner(context);

    expect(preview.preview).toEqual(committed.preview);
    expect(preview.nextState["local-projects"]).toHaveProperty("generated-1");
    expect(committed.nextState["local-projects"]).toHaveProperty("generated-1");
    expect(uuidCalls).toBe(1);
  });

  it("restores an exactly matching hidden folder set with its original ID", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createAddPlanner({
      folders: ["./hidden"],
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000100000,
        paths,
        uuid: () => "must-not-be-used",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const localProjects = plan.nextState["local-projects"] as JsonObject;
    const registry = plan.nextState["codex-project"] as JsonObject;
    const hiddenProjects = registry.hiddenProjects as JsonObject;

    expect(localProjects).toHaveProperty(
      "44444444-4444-4444-8444-444444444444",
    );
    expect(hiddenProjects).not.toHaveProperty(
      "44444444-4444-4444-8444-444444444444",
    );
    expect((plan.nextState["project-order"] as string[])[2]).toBe(
      "44444444-4444-4444-8444-444444444444",
    );
    expect(
      (plan.nextState["thread-project-assignments"] as JsonObject)[
        "session-hidden"
      ],
    ).toBe("44444444-4444-4444-8444-444444444444");
  });
});

describe("rename mutation planner", () => {
  it("renames a hidden project without changing its roots or relationships", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createRenamePlanner({
      name: "Renamed Hidden",
      selector: "Hidden",
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000200000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const registry = plan.nextState["codex-project"] as JsonObject;
    const hiddenProjects = registry.hiddenProjects as JsonObject;
    const hiddenEntry = hiddenProjects[
      "44444444-4444-4444-8444-444444444444"
    ] as JsonObject;
    const project = hiddenEntry.project as JsonObject;

    expect(project.name).toBe("Renamed Hidden");
    expect(project.updatedAt).toBe(1770000200000);
    expect(project.rootPaths).toEqual(["/Users/example/work/hidden"]);
    expect(plan.nextState["thread-project-assignments"]).toEqual(
      raw["thread-project-assignments"],
    );
  });
});

describe("folder mutation planners", () => {
  it("appends existing folders and updates the project timestamp", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createFolderAddPlanner({
      folders: ["./extra"],
      selector: "Alpha",
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000300000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const projects = plan.nextState["local-projects"] as JsonObject;
    const alpha = projects[
      "11111111-1111-4111-8111-111111111111"
    ] as JsonObject;

    expect(alpha.rootPaths).toEqual([
      "/Users/example/work/alpha",
      "/Users/example/work/extra",
    ]);
    expect(alpha.updatedAt).toBe(1770000300000);
  });

  it("removes a primary folder and promotes the next registered root", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createFolderRemovePlanner({
      folders: ["/Users/example/work/shared-two"],
      selector: "33333333-3333-4333-8333-333333333333",
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000400000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const projects = plan.nextState["local-projects"] as JsonObject;
    const project = projects[
      "33333333-3333-4333-8333-333333333333"
    ] as JsonObject;

    expect(project.rootPaths).toEqual(["/Users/example/archive/shared-two"]);
    expect(project.updatedAt).toBe(1770000400000);
  });

  it("replaces a registered root in place", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createFolderReplacePlanner({
      newFolder: "/Users/example/work/replacement",
      oldFolder: "/Users/example/work/shared-two",
      selector: "33333333-3333-4333-8333-333333333333",
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000500000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const projects = plan.nextState["local-projects"] as JsonObject;
    const project = projects[
      "33333333-3333-4333-8333-333333333333"
    ] as JsonObject;

    expect(project.rootPaths).toEqual([
      "/Users/example/work/replacement",
      "/Users/example/archive/shared-two",
    ]);
  });

  it("moves an existing registered root to primary", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createFolderPrimaryPlanner({
      folder: "/Users/example/archive/shared-two",
      selector: "33333333-3333-4333-8333-333333333333",
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000600000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const projects = plan.nextState["local-projects"] as JsonObject;
    const project = projects[
      "33333333-3333-4333-8333-333333333333"
    ] as JsonObject;

    expect(project.rootPaths).toEqual([
      "/Users/example/archive/shared-two",
      "/Users/example/work/shared-two",
    ]);
  });
});

describe("remove mutation planner", () => {
  it("shallow-hides a visible project while preserving its session relationships", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createRemovePlanner({
      selectors: ["Alpha"],
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000700000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const localProjects = plan.nextState["local-projects"] as JsonObject;
    const registry = plan.nextState["codex-project"] as JsonObject;
    const hiddenProjects = registry.hiddenProjects as JsonObject;
    const hiddenEntry = hiddenProjects[
      "11111111-1111-4111-8111-111111111111"
    ] as JsonObject;

    expect(localProjects).not.toHaveProperty(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(hiddenEntry).toMatchObject({
      hiddenAt: 1770000700000,
      priorSidebarPosition: 1,
      wasPinned: false,
    });
    expect((hiddenEntry.project as JsonObject).name).toBe("Alpha");
    expect(
      (plan.nextState["thread-project-assignments"] as JsonObject)[
        "session-visible"
      ],
    ).toBe("11111111-1111-4111-8111-111111111111");
    expect(
      (plan.nextState["sidebar-project-thread-orders"] as JsonObject)[
        "11111111-1111-4111-8111-111111111111"
      ],
    ).toEqual(["session-visible"]);
    expect(plan.nextState).not.toHaveProperty("selected-project");
  });

  it("deep-removes hidden project state and converts its sessions to projectless", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const planner = createRemovePlanner({
      deep: true,
      selectors: ["Hidden"],
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000800000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const registry = plan.nextState["codex-project"] as JsonObject;
    const hiddenProjects = registry.hiddenProjects as JsonObject;

    expect(hiddenProjects).not.toHaveProperty(
      "44444444-4444-4444-8444-444444444444",
    );
    expect(plan.nextState["thread-project-assignments"]).not.toHaveProperty(
      "session-hidden",
    );
    expect(plan.nextState["projectless-thread-ids"]).toContain("session-hidden");
    expect(plan.nextState["sidebar-project-thread-orders"]).not.toHaveProperty(
      "44444444-4444-4444-8444-444444444444",
    );
  });

  it("deep-removes current object-valued relationships and selection", async () => {
    const raw = (await readFixture("current-global-state.json")) as JsonObject;
    const planner = createRemovePlanner({
      deep: true,
      selectors: ["Current Shape"],
      services: {
        inspectDirectory: async (folder) => ({
          exists: true,
          identity: folder,
          isDirectory: true,
        }),
        now: () => 1770000800000,
        paths,
        uuid: () => "unused",
      },
    });

    const plan = await planner({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });

    expect(plan.nextState["thread-project-assignments"]).not.toHaveProperty(
      "session-current",
    );
    expect(plan.nextState["projectless-thread-ids"]).toContain(
      "session-current",
    );
    expect(plan.nextState["sidebar-project-thread-orders"]).not.toHaveProperty(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(plan.nextState).not.toHaveProperty("selected-project");
  });

  it("round-trips shallow hide and add-restore without losing relationships", async () => {
    const raw = (await readFixture("global-state.json")) as JsonObject;
    const services = {
      inspectDirectory: async (folder: string) => ({
        exists: true,
        identity: folder,
        isDirectory: true,
      }),
      now: () => 1770000900000,
      paths,
      uuid: () => "must-not-be-used",
    };
    const hide = createRemovePlanner({ selectors: ["Alpha"], services });
    const hidden = await hide({
      catalog: createProjectCatalog(raw),
      initializedSections: [],
      state: raw,
    });
    const restore = createAddPlanner({
      folders: ["/Users/example/work/alpha"],
      services,
    });
    const restored = await restore({
      catalog: createProjectCatalog(hidden.nextState),
      initializedSections: [],
      state: hidden.nextState,
    });

    expect(restored.nextState["thread-project-assignments"]).toEqual(
      raw["thread-project-assignments"],
    );
    expect(restored.nextState["sidebar-project-thread-orders"]).toEqual(
      raw["sidebar-project-thread-orders"],
    );
    expect(restored.nextState["project-order"]).toEqual(raw["project-order"]);
  });
});
