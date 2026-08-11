import { describe, expect, it } from "vitest";
import { createProjectCatalog, GlobalStateValidationError } from "../../src/domain/model.js";
import {
  DoctorFindingSchema,
  GlobalStateSchema,
  HiddenRegistryV1Schema,
  LocalProjectSchema,
  ProjectExportV1Schema,
} from "../../src/domain/schemas.js";
import { readFixture } from "../helpers/fixtures.js";

describe("runtime schemas", () => {
  it("accepts a sanitized global state and tolerant unknown JSON fields", async () => {
    const fixture = await readFixture("global-state.json");
    const result = GlobalStateSchema.safeParse(fixture);

    expect(result.success).toBe(true);
    if (result.success) {
      const future = result.data["future-top-level"];
      expect(future).toEqual(
        JSON.parse(
          '{"__proto__":{"preserved":true},"nested":[1,"two",null]}',
        ),
      );
      expect(Object.hasOwn(future as object, "__proto__")).toBe(true);
    }
  });

  it("accepts current object-valued relationship records", async () => {
    const fixture = await readFixture("current-global-state.json");

    expect(GlobalStateSchema.safeParse(fixture).success).toBe(true);
    const catalog = createProjectCatalog(fixture);
    expect(catalog.projects).toHaveLength(1);
    expect(catalog.projects[0]).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      status: "visible",
    });
  });

  it("rejects malformed current relationship records", () => {
    expect(
      GlobalStateSchema.safeParse({
        "thread-project-assignments": {
          session: {
            projectKind: "local",
            projectId: 42,
          },
        },
      }).success,
    ).toBe(false);
    expect(
      GlobalStateSchema.safeParse({
        "sidebar-project-thread-orders": {
          project: { threadIds: "not-an-array" },
        },
      }).success,
    ).toBe(false);
  });

  it("rejects malformed known project fields", () => {
    const result = LocalProjectSchema.safeParse({
      id: "project-id",
      name: "No roots",
      rootPaths: [],
      createdAt: 1,
      updatedAt: 2,
    });

    expect(result.success).toBe(false);
  });

  it("accepts the registry v1 minimum while tolerating future metadata", () => {
    const result = HiddenRegistryV1Schema.safeParse({
      schemaVersion: 1,
      hiddenProjects: {
        "project-id": {
          project: {
            id: "project-id",
            name: "Hidden",
            rootPaths: ["/example"],
            createdAt: 1,
            updatedAt: 2,
          },
          hiddenAt: 3,
          priorPinned: true,
        },
      },
    });

    expect(result.success).toBe(true);
  });

  it("accepts the sanitized export v1 fixture", async () => {
    const fixture = await readFixture("export-v1.json");
    expect(ProjectExportV1Schema.safeParse(fixture).success).toBe(true);
  });

  it("defines stable doctor finding primitives", () => {
    expect(
      DoctorFindingSchema.safeParse({
        code: "STALE_ASSIGNMENT",
        severity: "warning",
        message: "A session references an absent project.",
        fixable: false,
        projectId: "55555555-5555-4555-8555-555555555555",
        details: { sessionCount: 1 },
      }).success,
    ).toBe(true);
    expect(
      DoctorFindingSchema.safeParse({
        code: "not stable",
        severity: "warning",
        message: "invalid code",
        fixable: false,
      }).success,
    ).toBe(false);
  });
});

describe("normalized project catalog", () => {
  it("retains the untouched raw tree and exposes visible, hidden, and stale projects", async () => {
    const fixture = await readFixture("global-state.json");
    const snapshot = structuredClone(fixture);

    const catalog = createProjectCatalog(fixture);

    expect(catalog.raw).toBe(fixture);
    expect(fixture).toStrictEqual(snapshot);
    expect(catalog.projects.map(({ status }) => status)).toEqual([
      "visible",
      "visible",
      "visible",
      "hidden",
      "stale",
    ]);
    expect(
      catalog.byId.get("55555555-5555-4555-8555-555555555555")?.[0]?.status,
    ).toBe("stale");
  });

  it("does not synthesize a stale project for case-only UUID assignment spelling", () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const catalog = createProjectCatalog({
      "local-projects": {
        [id]: {
          createdAt: 1,
          id,
          name: "Case Stable",
          rootPaths: ["/tmp/case-stable"],
          updatedAt: 2,
        },
      },
      "thread-project-assignments": {
        session: id.toUpperCase(),
      },
    });

    expect(catalog.projects).toHaveLength(1);
    expect(catalog.projects[0]?.status).toBe("visible");
  });

  it("reports structural validation paths without mutating the input", () => {
    const input = {
      "local-projects": {
        bad: {
          id: "bad",
          name: "Bad",
          rootPaths: [],
          createdAt: 1,
          updatedAt: 2,
        },
      },
    };

    expect(() => createProjectCatalog(input)).toThrow(GlobalStateValidationError);
    expect(input["local-projects"].bad.rootPaths).toEqual([]);
  });
});
