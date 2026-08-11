import { describe, expect, it } from "vitest";
import { detectTerminalStyle, folderLink } from "../../src/terminal/style.js";

describe("terminal style detection", () => {
  it("enables colors and hyperlinks for an interactive terminal", () => {
    expect(
      detectTerminalStyle({ env: { TERM: "xterm-256color" }, isTTY: true }),
    ).toEqual({ colors: true, hyperlinks: true });
  });

  it("respects independent color and hyperlink opt-outs", () => {
    expect(
      detectTerminalStyle({
        env: { NO_COLOR: "1", TERM: "xterm-256color" },
        isTTY: true,
      }),
    ).toEqual({ colors: false, hyperlinks: true });
    expect(
      detectTerminalStyle({
        env: { NO_HYPERLINKS: "1", TERM: "xterm-256color" },
        isTTY: true,
      }),
    ).toEqual({ colors: true, hyperlinks: false });
  });

  it("keeps pipes and dumb terminals free of control sequences", () => {
    expect(
      detectTerminalStyle({ env: { TERM: "xterm-256color" }, isTTY: false }),
    ).toEqual({ colors: false, hyperlinks: false });
    expect(
      detectTerminalStyle({ env: { TERM: "dumb" }, isTTY: true }),
    ).toEqual({ colors: false, hyperlinks: false });
  });

  it("supports explicit forcing for snapshots and compatible wrappers", () => {
    expect(
      detectTerminalStyle({
        env: {
          FORCE_COLOR: "1",
          FORCE_HYPERLINK: "1",
          NO_COLOR: "1",
          NO_HYPERLINKS: "1",
          TERM: "dumb",
        },
        isTTY: false,
      }),
    ).toEqual({ colors: true, hyperlinks: true });
  });

  it("formats absolute paths into stable file hyperlinks", () => {
    const linked = folderLink("/work/rose garden", {
      colors: false,
      hyperlinks: true,
    });
    expect(linked).toContain("\u001B]8;;file:///work/rose%20garden\u001B\\");
  });
});
