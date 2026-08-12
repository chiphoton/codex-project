import { describe, expect, it } from "vitest";
import { createPathAdapter } from "../../src/platform/path-adapter.js";

describe("POSIX path adapter", () => {
  const paths = createPathAdapter({
    platform: "posix",
    cwd: "/Users/example/work",
    homeDirectory: "/Users/example",
  });

  it("classifies only explicit POSIX paths as paths", () => {
    expect(paths.isPathSelector("alpha")).toBe(false);
    expect(paths.isPathSelector("./alpha")).toBe(true);
    expect(paths.isPathSelector("../alpha")).toBe(true);
    expect(paths.isPathSelector("~/alpha")).toBe(true);
    expect(paths.isPathSelector("nested/alpha")).toBe(true);
    expect(paths.isPathSelector("/absolute/alpha")).toBe(true);
    expect(paths.isPathSelector("nested\\alpha")).toBe(false);
  });

  it("resolves relative and home paths and removes non-root trailing separators", () => {
    expect(paths.normalize("./alpha/")).toBe("/Users/example/work/alpha");
    expect(paths.normalize("../alpha")).toBe("/Users/example/alpha");
    expect(paths.normalize("~/alpha")).toBe("/Users/example/alpha");
    expect(paths.normalize("/")).toBe("/");
  });

  it("preserves absolute Windows paths in POSIX mode", () => {
    expect(paths.normalize("C:\\Work\\Alpha\\")).toBe("C:\\Work\\Alpha");
  });

  it("keeps POSIX comparisons case-sensitive", () => {
    expect(paths.equals("/Work/Alpha", "/Work/Alpha/")).toBe(true);
    expect(paths.equals("/Work/Alpha", "/work/alpha")).toBe(false);
  });
});

describe("Windows path adapter", () => {
  const paths = createPathAdapter({
    platform: "win32",
    cwd: "C:\\Users\\Example\\work",
    homeDirectory: "C:\\Users\\Example",
  });

  it("classifies drive, UNC, slash, backslash, relative, and home paths", () => {
    expect(paths.isPathSelector("alpha")).toBe(false);
    expect(paths.isPathSelector("C:\\Work\\Alpha")).toBe(true);
    expect(paths.isPathSelector("C:Alpha")).toBe(true);
    expect(paths.isPathSelector("\\\\server\\share\\Repo")).toBe(true);
    expect(paths.isPathSelector("//server/share/Repo")).toBe(true);
    expect(paths.isPathSelector(".\\Alpha")).toBe(true);
    expect(paths.isPathSelector("~\\Alpha")).toBe(true);
  });

  it("normalizes drive, relative, home, and UNC forms", () => {
    expect(paths.normalize("C:/Work/Alpha/")).toBe("C:\\Work\\Alpha");
    expect(paths.normalize(".\\Alpha")).toBe(
      "C:\\Users\\Example\\work\\Alpha",
    );
    expect(paths.normalize("~/Alpha")).toBe("C:\\Users\\Example\\Alpha");
    expect(paths.normalize("//server/share/Repo/")).toBe(
      "\\\\server\\share\\Repo",
    );
  });

  it("case-folds native drive, UNC, and WSL share comparisons", () => {
    expect(paths.equals("C:\\Work\\Alpha", "c:/work/ALPHA")).toBe(true);
    expect(
      paths.equals("\\\\server\\share\\Repo", "//SERVER/SHARE/repo"),
    ).toBe(true);
    expect(
      paths.equals(
        "\\\\wsl$\\Ubuntu\\home\\example\\repo",
        "//WSL$/ubuntu/HOME/EXAMPLE/REPO",
      ),
    ).toBe(true);
  });
});
