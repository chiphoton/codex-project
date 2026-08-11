import { describe, expect, it } from "vitest";
import { createProjectCatalog } from "../../src/domain/model.js";
import {
  resolveProjectSelector,
  resolveProjectSelectors,
  SelectorResolutionError,
  SelectorSetResolutionError,
} from "../../src/domain/selectors.js";
import { createPathAdapter } from "../../src/platform/path-adapter.js";
import { readFixture } from "../helpers/fixtures.js";

const posixPaths = createPathAdapter({
  platform: "posix",
  cwd: "/Users/example/work",
  homeDirectory: "/Users/example",
});

const windowsPaths = createPathAdapter({
  platform: "win32",
  cwd: "C:\\Users\\Example\\work",
  homeDirectory: "C:\\Users\\Example",
});

describe("project selector resolution", () => {
  it("resolves exact IDs before names, including stale IDs", async () => {
    const fixture = (await readFixture("global-state.json")) as Record<
      string,
      unknown
    >;
    const localProjects = fixture["local-projects"] as Record<string, unknown>;
    localProjects["66666666-6666-4666-8666-666666666666"] = {
      id: "66666666-6666-4666-8666-666666666666",
      name: "55555555-5555-4555-8555-555555555555",
      rootPaths: ["/Users/example/work/id-shaped-name"],
      createdAt: 1,
      updatedAt: 2,
    };
    const catalog = createProjectCatalog(fixture);

    const resolved = resolveProjectSelector(
      catalog,
      "55555555-5555-4555-8555-555555555555",
      posixPaths,
    );

    expect(resolved.method).toBe("id");
    expect(resolved.project.status).toBe("stale");
  });

  it("matches UUID spelling case-insensitively without changing the stored ID", async () => {
    const catalog = createProjectCatalog(
      await readFixture("windows-global-state.json"),
    );

    const resolved = resolveProjectSelector(
      catalog,
      "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
      windowsPaths,
    );

    expect(resolved.method).toBe("id");
    expect(resolved.project.id).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  });

  it("rejects duplicate exact names and reports matching names and IDs", async () => {
    const catalog = createProjectCatalog(await readFixture("global-state.json"));

    let caught: unknown;
    try {
      resolveProjectSelector(catalog, "Shared", posixPaths);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SelectorResolutionError);
    const resolutionError = caught as SelectorResolutionError;
    expect(resolutionError.reason).toBe("ambiguous");
    expect(resolutionError.matches).toHaveLength(2);
    expect(resolutionError.message).toContain(
      "22222222-2222-4222-8222-222222222222",
    );
    expect(resolutionError.message).toContain(
      "33333333-3333-4333-8333-333333333333",
    );
  });

  it("resolves relative POSIX paths against cwd and finds hidden projects", async () => {
    const catalog = createProjectCatalog(await readFixture("global-state.json"));

    const relative = resolveProjectSelector(catalog, "./alpha", posixPaths);
    const hidden = resolveProjectSelector(
      catalog,
      "/Users/example/work/hidden/",
      posixPaths,
    );

    expect(relative.method).toBe("path");
    expect(relative.project.name).toBe("Alpha");
    expect(hidden.project.status).toBe("hidden");
  });

  it("treats separator-containing names as paths", () => {
    const catalog = createProjectCatalog({
      "local-projects": {
        project: {
          id: "project",
          name: "nested/name",
          rootPaths: ["/elsewhere"],
          createdAt: 1,
          updatedAt: 2,
        },
      },
    });

    expect(() =>
      resolveProjectSelector(catalog, "nested/name", posixPaths),
    ).toThrow(SelectorResolutionError);
  });

  it("rejects a root path shared by multiple project records", () => {
    const catalog = createProjectCatalog({
      "local-projects": {
        one: {
          id: "one",
          name: "One",
          rootPaths: ["/same/root"],
          createdAt: 1,
          updatedAt: 2,
        },
        two: {
          id: "two",
          name: "Two",
          rootPaths: ["/same/root/"],
          createdAt: 1,
          updatedAt: 2,
        },
      },
    });

    expect(() => resolveProjectSelector(catalog, "/same/root", posixPaths)).toThrow(
      expect.objectContaining({ reason: "ambiguous" }),
    );
  });

  it("resolves the complete set before de-duplicating by project ID", async () => {
    const catalog = createProjectCatalog(await readFixture("global-state.json"));
    const resolved = resolveProjectSelectors(
      catalog,
      [
        "Alpha",
        "11111111-1111-4111-8111-111111111111",
        "/Users/example/work/hidden",
      ],
      posixPaths,
    );

    expect(resolved.map(({ project }) => project.id)).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "44444444-4444-4444-8444-444444444444",
    ]);
  });

  it("collects all selector failures for an all-or-nothing resolution", async () => {
    const catalog = createProjectCatalog(await readFixture("global-state.json"));

    let caught: unknown;
    try {
      resolveProjectSelectors(catalog, ["Shared", "Missing"], posixPaths);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SelectorSetResolutionError);
    expect((caught as SelectorSetResolutionError).failures).toHaveLength(2);
  });
});

describe("native Windows selector resolution", () => {
  it("matches drive paths case-insensitively across slash forms", async () => {
    const catalog = createProjectCatalog(
      await readFixture("windows-global-state.json"),
    );
    const resolved = resolveProjectSelector(
      catalog,
      "c:/work/ALPHA",
      windowsPaths,
    );

    expect(resolved.project.id).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(resolved.project.status).toBe("visible");
  });

  it("matches hidden UNC and visible WSL share roots", async () => {
    const catalog = createProjectCatalog(
      await readFixture("windows-global-state.json"),
    );
    const unc = resolveProjectSelector(
      catalog,
      "//SERVER/share/repo",
      windowsPaths,
    );
    const wsl = resolveProjectSelector(
      catalog,
      "//wsl$/ubuntu/home/example/repo",
      windowsPaths,
    );

    expect(unc.project.status).toBe("hidden");
    expect(unc.project.id).toBe("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    expect(wsl.project.name).toBe("WSL Share");
  });

  it("resolves stale Windows project IDs", async () => {
    const catalog = createProjectCatalog(
      await readFixture("windows-global-state.json"),
    );
    const resolved = resolveProjectSelector(
      catalog,
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      windowsPaths,
    );

    expect(resolved.project.status).toBe("stale");
  });
});
