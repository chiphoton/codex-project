import { readdir, readFile, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import type { PathAdapter } from "../platform/path-adapter.js";
import type { StateSnapshot } from "../state/read.js";
import {
  resolveProjectSelectors,
  type ResolvedProjectSelector,
} from "../domain/selectors.js";
import type { ProjectReference } from "../domain/model.js";
import {
  assignedProjectId,
  assignmentWorkingDirectory,
  orderedThreadIds,
} from "../domain/relationships.js";
import {
  folderLink,
  styleText,
  type HumanFormatOptions,
  type TerminalTone,
} from "../terminal/style.js";

export interface ListProjectRow {
  readonly folderCount: number;
  readonly id: string;
  readonly missingFolders: readonly string[];
  readonly name: string | null;
  readonly primaryFolder: string | null;
  readonly sessionCount: number;
  readonly sessions?: readonly ListSessionRow[];
  readonly status: ProjectReference["status"];
}

export interface ListSessionRow {
  readonly id: string;
  readonly localStatus: "active" | "archived" | "missing-local";
  readonly order: number | null;
  readonly title: string | null;
  readonly updatedAt: number | string | null;
  readonly workingDirectory: string | null;
}

export interface ListOutput {
  readonly projects: readonly ListProjectRow[];
  readonly schemaVersion: 1;
}

export interface FolderListRow {
  readonly exists: boolean;
  readonly path: string;
  readonly primary: boolean;
}

export interface FolderListOutput {
  readonly folders: readonly FolderListRow[];
  readonly project: {
    readonly id: string;
    readonly name: string;
    readonly status: Exclude<ProjectReference["status"], "stale">;
  };
  readonly schemaVersion: 1;
}

export interface ListProjectsOptions {
  readonly all?: boolean;
  readonly directoryExists?: (directory: string) => Promise<boolean>;
  readonly paths: PathAdapter;
  readonly selectors?: readonly string[];
}

function uuidLike(value: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

function sameProjectId(left: string, right: string): boolean {
  return uuidLike(left) && uuidLike(right)
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

async function defaultDirectoryExists(directory: string): Promise<boolean> {
  try {
    return (await stat(directory)).isDirectory();
  } catch {
    return false;
  }
}

function chosenProjects(
  snapshot: StateSnapshot,
  options: ListProjectsOptions,
): readonly ProjectReference[] {
  const selectors = options.selectors ?? [];
  if (selectors.length > 0) {
    return resolveProjectSelectors(snapshot.catalog, selectors, options.paths).map(
      ({ project }: ResolvedProjectSelector) => project,
    );
  }
  return snapshot.catalog.projects.filter(
    ({ status }) => options.all === true || status === "visible",
  );
}

interface SessionIndexMetadata {
  readonly title: string | null;
  readonly updatedAt: number | string | null;
}

async function loadSessionIndex(
  codexHome: string,
): Promise<ReadonlyMap<string, SessionIndexMetadata>> {
  let contents: string;
  try {
    contents = await readFile(path.join(codexHome, "session_index.jsonl"), "utf8");
  } catch {
    return new Map();
  }
  const index = new Map<string, SessionIndexMetadata>();
  for (const line of contents.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      const id = [value.id, value.sessionId, value.thread_id].find(
        (candidate): candidate is string => typeof candidate === "string",
      );
      if (id === undefined) {
        continue;
      }
      const title = [
        value.title,
        value.name,
        value.threadName,
        value.thread_name,
      ].find(
        (candidate): candidate is string => typeof candidate === "string",
      );
      const updatedAt = [value.updatedAt, value.updated_at].find(
        (candidate): candidate is number | string =>
          typeof candidate === "number" || typeof candidate === "string",
      );
      index.set(id, {
        title: title ?? null,
        updatedAt: updatedAt ?? null,
      });
    } catch {
      // Doctor owns malformed index diagnostics; list skips unreadable rows.
    }
  }
  return index;
}

async function markSessionFiles(
  directory: string,
  sessionIds: readonly string[],
  status: "active" | "archived",
  statuses: Map<string, "active" | "archived">,
): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await markSessionFiles(entryPath, sessionIds, status, statuses);
        return;
      }
      if (!entry.isFile()) {
        return;
      }
      for (const sessionId of sessionIds) {
        if (entry.name.includes(sessionId) && !statuses.has(sessionId)) {
          statuses.set(sessionId, status);
        }
      }
    }),
  );
}

function stringRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function sessionRows(
  snapshot: StateSnapshot,
  project: ProjectReference,
): Promise<readonly ListSessionRow[]> {
  const assignments = stringRecord(snapshot.raw["thread-project-assignments"]);
  const sessionIds = Object.entries(assignments).flatMap(
    ([sessionId, assignment]) => {
      const projectId = assignedProjectId(assignment);
      return projectId !== undefined && sameProjectId(projectId, project.id)
        ? [sessionId]
        : [];
    },
  );
  const orders = stringRecord(snapshot.raw["sidebar-project-thread-orders"]);
  const orderEntry = Object.entries(orders).find(([projectId]) =>
    sameProjectId(projectId, project.id),
  )?.[1];
  const order = orderedThreadIds(orderEntry);
  sessionIds.sort((left, right) => {
    const leftOrder = order.indexOf(left);
    const rightOrder = order.indexOf(right);
    if (leftOrder === -1 && rightOrder === -1) {
      return left.localeCompare(right);
    }
    if (leftOrder === -1) {
      return 1;
    }
    if (rightOrder === -1) {
      return -1;
    }
    return leftOrder - rightOrder;
  });

  const index = await loadSessionIndex(snapshot.location.codexHome);
  const localStatuses = new Map<string, "active" | "archived">();
  await markSessionFiles(
    path.join(snapshot.location.codexHome, "sessions"),
    sessionIds,
    "active",
    localStatuses,
  );
  await markSessionFiles(
    path.join(snapshot.location.codexHome, "archived_sessions"),
    sessionIds,
    "archived",
    localStatuses,
  );
  const workspaceRoots = stringRecord(snapshot.raw["thread-workspace-root-hints"]);

  return sessionIds.map((id) => {
    const metadata = index.get(id);
    const workingDirectory = workspaceRoots[id];
    const assignedDirectory = assignmentWorkingDirectory(assignments[id]);
    const orderIndex = order.indexOf(id);
    return {
      id,
      localStatus: localStatuses.get(id) ?? "missing-local",
      order: orderIndex === -1 ? null : orderIndex,
      title: metadata?.title ?? null,
      updatedAt: metadata?.updatedAt ?? null,
      workingDirectory:
        assignedDirectory ??
        (typeof workingDirectory === "string" ? workingDirectory : null),
    };
  });
}

export async function listProjects(
  snapshot: StateSnapshot,
  options: ListProjectsOptions,
): Promise<ListOutput> {
  const directoryExists = options.directoryExists ?? defaultDirectoryExists;
  const assignments = snapshot.raw["thread-project-assignments"];
  const assignedProjectIds =
    typeof assignments === "object" &&
    assignments !== null &&
    !Array.isArray(assignments)
      ? Object.values(assignments).flatMap((value) => {
          const projectId = assignedProjectId(value);
          return projectId === undefined ? [] : [projectId];
        })
      : [];

  const projects = await Promise.all(
    chosenProjects(snapshot, options).map(async (project): Promise<ListProjectRow> => {
      const folderChecks = await Promise.all(
        project.rootPaths.map(async (folder) => ({
          exists: await directoryExists(folder),
          folder,
        })),
      );
      const base = {
        folderCount: project.rootPaths.length,
        id: project.id,
        missingFolders: folderChecks
          .filter(({ exists }) => !exists)
          .map(({ folder }) => folder),
        name: project.name ?? null,
        primaryFolder: project.rootPaths[0] ?? null,
        sessionCount: assignedProjectIds.filter((id) => sameProjectId(id, project.id))
          .length,
        status: project.status,
      };
      return (options.selectors?.length ?? 0) > 0
        ? { ...base, sessions: await sessionRows(snapshot, project) }
        : base;
    }),
  );
  return { projects, schemaVersion: 1 };
}

function countLabel(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function label(value: string, options: HumanFormatOptions): string {
  return styleText(value, { tone: "muted" }, options);
}

function identifier(
  value: string,
  options: HumanFormatOptions,
  bold = false,
): string {
  return styleText(value, { bold, tone: "id" }, options);
}

function statusText(
  value: ProjectReference["status"],
  options: HumanFormatOptions,
): string {
  return styleText(
    value,
    { tone: value === "visible" ? "success" : "muted" },
    options,
  );
}

function localStatusText(
  value: ListSessionRow["localStatus"],
  options: HumanFormatOptions,
): string {
  const tone: TerminalTone =
    value === "active" ? "success" : value === "archived" ? "muted" : "warning";
  return styleText(value, { tone }, options);
}

function highlightedCount(
  count: number,
  singular: string,
  tone: "folderCount" | "sessionCount",
  options: HumanFormatOptions,
  plural = `${singular}s`,
): string {
  return `${styleText(String(count), { bold: true, tone }, options)} ${
    count === 1 ? singular : plural
  }`;
}

function renderedFolder(
  folder: string | null,
  options: HumanFormatOptions,
): string {
  return folder === null
    ? styleText("-", { tone: "muted" }, options)
    : folderLink(folder, options);
}

export function formatProjectList(
  output: ListOutput,
  options: HumanFormatOptions = {},
): string {
  if (output.projects.length === 0) {
    return `${styleText("No projects found.", { tone: "muted" }, options)}\n`;
  }
  const blocks = output.projects.map((project, projectIndex) => {
    const missing = project.missingFolders.length;
    const status = [
      statusText(project.status, options),
      ...(missing === 0
        ? []
        : [
            styleText(countLabel(missing, "missing folder"), { tone: "warning" }, options),
          ]),
    ].join(", ");
    const lines = [
      `${projectIndex + 1}. ${styleText(project.name ?? "<stale>", { bold: true, tone: "accent" }, options)} [${status}] (${highlightedCount(project.folderCount, "folder", "folderCount", options)}, ${highlightedCount(project.sessionCount, "session", "sessionCount", options)})`,
      `   ${label("ID:", options)} ${identifier(project.id, options, true)}`,
      `   ${label("Primary folder:", options)} ${renderedFolder(project.primaryFolder, options)}`,
    ];
    if (project.sessions !== undefined) {
      if (project.sessions.length === 0) {
        lines.push(
          `   ${label("Session details:", options)} ${styleText("none", { tone: "muted" }, options)}`,
        );
      } else {
        lines.push(`   ${label("Session details:", options)}`);
        for (const [sessionIndex, session] of project.sessions.entries()) {
          lines.push(
            `     ${sessionIndex + 1}. ${styleText(session.title ?? "<untitled>", { tone: "info" }, options)} [${localStatusText(session.localStatus, options)}]`,
            `        ${label("ID:", options)} ${identifier(session.id, options)}`,
            `        ${label("Working directory:", options)} ${renderedFolder(session.workingDirectory, options)}`,
          );
        }
      }
    }
    return lines.join("\n");
  });
  return `${styleText("Projects", { bold: true, tone: "accent" }, options)} (${styleText(String(output.projects.length), { bold: true, tone: "accent" }, options)})\n\n${blocks.join("\n\n")}\n`;
}

export function formatFolderList(
  output: FolderListOutput,
  options: HumanFormatOptions = {},
): string {
  const blocks = output.folders.map(
    (folder, index) =>
      [
        `${index + 1}. ${folderLink(folder.path, options)}`,
        `   ${label("Role:", options)} ${styleText(folder.primary ? "primary" : "additional", { tone: folder.primary ? "folderCount" : "muted" }, options)}`,
        `   ${label("Status:", options)} ${styleText(folder.exists ? "present" : "missing", { tone: folder.exists ? "success" : "warning" }, options)}`,
      ].join("\n"),
  );
  return [
    `${label("Project:", options)} ${styleText(output.project.name, { bold: true, tone: "accent" }, options)} [${statusText(output.project.status, options)}]`,
    `${label("ID:", options)} ${identifier(output.project.id, options, true)}`,
    "",
    `${styleText("Folders", { bold: true, tone: "accent" }, options)} (${styleText(String(output.folders.length), { bold: true, tone: "folderCount" }, options)})`,
    ...(blocks.length === 0
      ? [styleText("None.", { tone: "muted" }, options)]
      : ["", blocks.join("\n\n")]),
    "",
  ].join("\n");
}
