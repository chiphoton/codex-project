import { pathToFileURL } from "node:url";

const ESC = "\u001B";
const RESET = `${ESC}[0m`;
const OSC8_END = `${ESC}]8;;${ESC}\\`;

export interface HumanFormatOptions {
  readonly colors?: boolean;
  readonly hyperlinks?: boolean;
}

export type TerminalTone =
  | "accent"
  | "error"
  | "folder"
  | "folderCount"
  | "id"
  | "info"
  | "muted"
  | "sessionCount"
  | "success"
  | "warning";

const TONE_CODES: Readonly<Record<TerminalTone, number>> = {
  accent: 147,
  error: 203,
  folder: 80,
  folderCount: 180,
  id: 111,
  info: 110,
  muted: 245,
  sessionCount: 110,
  success: 108,
  warning: 179,
};

export interface StyleTextOptions {
  readonly bold?: boolean;
  readonly tone: TerminalTone;
  readonly underline?: boolean;
}

function withoutControlCharacters(
  value: string,
  replacement: "" | " ",
): string {
  let result = "";
  let replacing = false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    if (control) {
      if (!replacing) {
        result += replacement;
      }
      replacing = true;
    } else {
      result += character;
      replacing = false;
    }
  }
  return result;
}

export function terminalText(value: string): string {
  return withoutControlCharacters(value, " ");
}

export function styleText(
  value: string,
  style: StyleTextOptions,
  options: HumanFormatOptions,
): string {
  const text = terminalText(value);
  if (options.colors !== true) {
    return text;
  }
  const codes = [
    ...(style.bold === true ? [1] : []),
    ...(style.underline === true ? [4] : []),
    38,
    5,
    TONE_CODES[style.tone],
  ];
  return `${ESC}[${codes.join(";")}m${text}${RESET}`;
}

export function hyperlink(
  text: string,
  uri: string,
  options: HumanFormatOptions,
): string {
  if (options.hyperlinks !== true) {
    return text;
  }
  const safeUri = withoutControlCharacters(uri, "");
  return `${ESC}]8;;${safeUri}${ESC}\\${text}${OSC8_END}`;
}

export function folderLink(
  folder: string,
  options: HumanFormatOptions,
): string {
  const text = styleText(
    folder,
    { tone: "folder", underline: options.hyperlinks === true },
    options,
  );
  const normalized = folder.replaceAll("\\", "/");
  const uri = /^[A-Za-z]:\//.test(normalized)
    ? `file:///${encodeURI(normalized)}`
    : normalized.startsWith("//")
      ? `file:${encodeURI(normalized)}`
      : normalized.startsWith("/")
        ? `file://${encodeURI(normalized)}`
      : pathToFileURL(folder).href;
  return hyperlink(text, uri, options);
}

export interface DetectTerminalStyleOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly isTTY: boolean;
}

function enabled(value: string | undefined): boolean {
  return value !== undefined && value !== "" && value !== "0";
}

export function detectTerminalStyle(
  options: DetectTerminalStyleOptions,
): Required<HumanFormatOptions> {
  const usableTerminal = options.isTTY && options.env.TERM !== "dumb";
  const colors = enabled(options.env.FORCE_COLOR)
    ? true
    : usableTerminal && !enabled(options.env.NO_COLOR);
  const hyperlinks = enabled(options.env.FORCE_HYPERLINK)
    ? true
    : usableTerminal && !enabled(options.env.NO_HYPERLINKS);
  return { colors, hyperlinks };
}
