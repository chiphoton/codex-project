import {
  access,
  lstat,
  readdir,
  readFile,
  realpath,
  stat,
} from "node:fs/promises";
import { constants as fsConstants, type Dirent } from "node:fs";
import path from "node:path";
import type { DoctorFinding } from "../domain/schemas.js";
import { resolveProjectSelectors } from "../domain/selectors.js";
import type { JsonObject } from "../domain/json.js";
import type { PathAdapter } from "../platform/path-adapter.js";
import type { StateLocation } from "../state/discovery.js";
import { readStateSnapshot, StateReadError, type StateSnapshot } from "../state/read.js";
import type { RequiredStateSection } from "../state/transaction.js";
import type { DirectoryInspection } from "../domain/mutations.js";
import { createProjectCatalog } from "../domain/model.js";
import {
  assignedProjectId,
  orderedThreadIds,
  selectedLocalProjectId,
} from "../domain/relationships.js";
import {
  folderLink,
  styleText,
  terminalText,
  type HumanFormatOptions,
  type TerminalTone,
} from "../terminal/style.js";

const REQUIRED_SECTIONS: readonly RequiredStateSection[] = [
  "local-projects",
  "pinned-project-ids",
  "project-order",
  "projectless-thread-ids",
  "sidebar-project-thread-orders",
  "thread-project-assignments",
];

export interface DoctorOutput {
  readonly findings: readonly DoctorFinding[];
  readonly healthy: boolean;
  readonly schemaVersion: 1;
}

export interface BackupRecord {
  readonly path: string;
  readonly size: number;
  readonly timestamp: string;
  readonly valid: boolean;
}

export interface BackupListOutput {
  readonly backups: readonly BackupRecord[];
  readonly schemaVersion: 1;
}

export interface DoctorOptions {
  readonly directoryExists?: (directory: string) => Promise<boolean>;
  readonly inspectDirectory?: (
    directory: string,
  ) => Promise<DirectoryInspection>;
  readonly paths: PathAdapter;
  readonly selectors?: readonly string[];
  readonly verbose?: boolean;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uuidLike(value: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

function idKey(value: string): string {
  return uuidLike(value) ? value.toLowerCase() : value;
}

async function defaultInspectDirectory(
  directory: string,
): Promise<DirectoryInspection> {
  try {
    const info = await stat(directory);
    return {
      exists: true,
      identity: await realpath(directory),
      isDirectory: info.isDirectory(),
    };
  } catch {
    return { exists: false, identity: directory, isDirectory: false };
  }
}

function finding(
  code: string,
  severity: DoctorFinding["severity"],
  message: string,
  extra: Partial<DoctorFinding> = {},
): DoctorFinding {
  return { code, fixable: false, message, severity, ...extra };
}

function selectedProjectKeys(
  snapshot: StateSnapshot,
  options: DoctorOptions,
): ReadonlySet<string> | undefined {
  const selectors = options.selectors ?? [];
  if (selectors.length === 0) {
    return undefined;
  }
  return new Set(
    resolveProjectSelectors(snapshot.catalog, selectors, options.paths).map(
      ({ project }) => idKey(project.id),
    ),
  );
}

async function stateFindings(
  snapshot: StateSnapshot,
  options: DoctorOptions,
): Promise<DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  const selected = selectedProjectKeys(snapshot, options);
  const inScope = (projectId: string) =>
    selected === undefined || selected.has(idKey(projectId));
  const existsOnly = options.directoryExists;
  const inspectDirectory: (
    directory: string,
  ) => Promise<DirectoryInspection> =
    options.inspectDirectory ??
    (existsOnly === undefined
      ? defaultInspectDirectory
      : async (directory: string) => ({
          exists: await existsOnly(directory),
          identity: directory,
          isDirectory: true,
        }));
  const raw = snapshot.raw;
  const rootInspections = new Map<string, DirectoryInspection>();

  for (const section of REQUIRED_SECTIONS) {
    if (!Object.hasOwn(raw, section)) {
      findings.push(
        finding(
          "MISSING_STATE_SECTION",
          "warning",
          `Known state section ${section} is missing; mutations require --force to initialize it`,
          { details: { section } },
        ),
      );
    }
  }

  const knownIds = new Set(
    snapshot.catalog.projects
      .filter(({ status }) => status !== "stale")
      .map(({ id }) => idKey(id)),
  );
  const visibleIds = new Set(
    snapshot.catalog.projects
      .filter(({ status }) => status === "visible")
      .map(({ id }) => idKey(id)),
  );

  for (const project of snapshot.catalog.projects) {
    if (project.status === "stale" || !inScope(project.id)) {
      continue;
    }
    if (project.recordKey !== project.project.id) {
      findings.push(
        finding(
          "PROJECT_KEY_ID_MISMATCH",
          "error",
          `Project object key ${project.recordKey} does not equal project.id ${project.project.id}`,
          { projectId: project.id },
        ),
      );
    }
    for (const rootPath of project.rootPaths) {
      const inspection = await inspectDirectory(rootPath);
      rootInspections.set(rootPath, inspection);
      if (!inspection.exists || !inspection.isDirectory) {
        findings.push(
          finding(
            "MISSING_PROJECT_FOLDER",
            "warning",
            `Project folder does not exist: ${rootPath}`,
            { path: rootPath, projectId: project.id },
          ),
        );
      }
    }
  }

  const rootOwners = new Map<
    string,
    Array<{ id: string; name: string; path: string }>
  >();
  for (const project of snapshot.catalog.projects) {
    if (project.status === "stale" || !inScope(project.id)) {
      continue;
    }
    for (const rootPath of project.rootPaths) {
      const inspection =
        rootInspections.get(rootPath) ?? (await inspectDirectory(rootPath));
      rootInspections.set(rootPath, inspection);
      const key = options.paths.comparisonKey(
        inspection.exists ? inspection.identity : rootPath,
      );
      const owners = rootOwners.get(key) ?? [];
      owners.push({ id: project.id, name: project.name, path: rootPath });
      rootOwners.set(key, owners);
    }
  }
  for (const owners of rootOwners.values()) {
    if (owners.length > 1) {
      findings.push(
        finding(
          "DUPLICATE_PROJECT_ROOT",
          "error",
          `Normalized project root is registered ${owners.length} times: ${owners[0]?.path ?? "<unknown>"}`,
          { details: { owners } },
        ),
      );
    }
  }

  const order = raw["project-order"];
  if (Array.isArray(order)) {
    for (const id of order) {
      if (typeof id === "string" && !visibleIds.has(idKey(id))) {
        findings.push(
          finding(
            "UNKNOWN_PROJECT_ORDER_REFERENCE",
            "warning",
            `Sidebar order references absent visible project ${id}`,
            { projectId: id },
          ),
        );
      }
    }
    for (const id of visibleIds) {
      if (!order.some((entry) => typeof entry === "string" && idKey(entry) === id)) {
        findings.push(
          finding(
            "PROJECT_MISSING_FROM_ORDER",
            "warning",
            `Visible project ${id} is missing from sidebar order`,
            { projectId: id },
          ),
        );
      }
    }
  }

  const pinned = raw["pinned-project-ids"];
  if (Array.isArray(pinned)) {
    for (const id of pinned) {
      if (typeof id === "string" && !visibleIds.has(idKey(id))) {
        findings.push(
          finding(
            "UNKNOWN_PINNED_PROJECT",
            "warning",
            `Pinned project ${id} is not visible`,
            { projectId: id },
          ),
        );
      }
    }
  }

  const selectedProject = selectedLocalProjectId(raw["selected-project"]);
  if (
    typeof selectedProject === "string" &&
    uuidLike(selectedProject) &&
    !visibleIds.has(idKey(selectedProject))
  ) {
    findings.push(
      finding(
        "UNKNOWN_SELECTED_PROJECT",
        "warning",
        `Selected local project ${selectedProject} is not visible`,
        { projectId: selectedProject },
      ),
    );
  }

  const projectless = new Set(
    Array.isArray(raw["projectless-thread-ids"])
      ? raw["projectless-thread-ids"].filter(
          (value): value is string => typeof value === "string",
        )
      : [],
  );
  const assignments = raw["thread-project-assignments"];
  if (isObject(assignments)) {
    const staleCounts = new Map<string, number>();
    for (const [sessionId, assignment] of Object.entries(assignments)) {
      const projectId = assignedProjectId(assignment);
      if (projectId === undefined) {
        continue;
      }
      if (projectless.has(sessionId)) {
        findings.push(
          finding(
            "CONTRADICTORY_SESSION_MEMBERSHIP",
            "error",
            `Session ${sessionId} is both assigned and projectless`,
            { projectId, sessionId },
          ),
        );
      }
      if (!knownIds.has(idKey(projectId))) {
        staleCounts.set(projectId, (staleCounts.get(projectId) ?? 0) + 1);
      }
    }
    for (const [projectId, sessionCount] of staleCounts) {
      if (inScope(projectId)) {
        findings.push(
          finding(
            "STALE_PROJECT_ASSIGNMENT",
            "warning",
            `${sessionCount} session(s) reference absent project ${projectId}`,
            { details: { sessionCount }, projectId },
          ),
        );
      }
    }

    const sessionOrders = raw["sidebar-project-thread-orders"];
    if (isObject(sessionOrders)) {
      for (const [projectId, orderedSessions] of Object.entries(sessionOrders)) {
        if (!inScope(projectId)) {
          continue;
        }
        const threadIds = orderedThreadIds(orderedSessions);
        if (!knownIds.has(idKey(projectId))) {
          findings.push(
            finding(
              "UNKNOWN_SESSION_ORDER_PROJECT",
              "warning",
              `Session order references absent project ${projectId}`,
              { projectId },
            ),
          );
        }
        const seenSessions = new Set<string>();
        for (const value of threadIds) {
          if (seenSessions.has(value)) {
            findings.push(
              finding(
                "DUPLICATE_SESSION_ORDER",
                "warning",
                `Session ${value} appears more than once in project order`,
                { projectId, sessionId: value },
              ),
            );
          }
          seenSessions.add(value);
          const assignedProject = assignedProjectId(assignments[value]);
          if (assignedProject === undefined) {
            findings.push(
              finding(
                "UNASSIGNED_SESSION_ORDER",
                "warning",
                `Ordered session ${value} has no project assignment`,
                { projectId, sessionId: value },
              ),
            );
          } else if (idKey(assignedProject) !== idKey(projectId)) {
            findings.push(
              finding(
                "WRONG_PROJECT_SESSION_ORDER",
                "error",
                `Session ${value} is ordered under ${projectId} but assigned to ${assignedProject}`,
                { projectId, sessionId: value },
              ),
            );
          }
        }
      }
    }
  }

  return findings;
}

function stateReadFinding(error: StateReadError): DoctorFinding {
  return finding(
    `STATE_${error.code}`,
    "error",
    error.message,
  );
}

export async function listBackups(
  location: StateLocation,
): Promise<BackupListOutput> {
  let entries: Dirent<string>[];
  try {
    entries = await readdir(location.codexHome, { withFileTypes: true });
  } catch {
    return { backups: [], schemaVersion: 1 };
  }
  const escapedName = path
    .basename(location.stateFile)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const backupPattern = new RegExp(
    `^${escapedName}\\.backups-(\\d{8}_\\d{6}_\\d{3})\\.json$`,
  );
  const backups: BackupRecord[] = [];
  for (const entry of entries) {
    const match = backupPattern.exec(entry.name);
    if (!entry.isFile() || match === null) {
      continue;
    }
    const backupPath = path.join(location.codexHome, entry.name);
    let valid = false;
    try {
      const parsed = JSON.parse(await readFile(backupPath, "utf8")) as unknown;
      const catalog = createProjectCatalog(parsed);
      const missing = REQUIRED_SECTIONS.filter(
        (section) => !Object.hasOwn(catalog.raw, section),
      );
      if (missing.length > 0) {
        throw new Error(`missing full-state sections: ${missing.join(", ")}`);
      }
      valid = true;
    } catch {
      // Invalid backups remain visible so callers can inspect them explicitly.
    }
    backups.push({
      path: backupPath,
      size: (await stat(backupPath)).size,
      timestamp: match[1] ?? "",
      valid,
    });
  }
  backups.sort(
    (left, right) =>
      right.timestamp.localeCompare(left.timestamp) ||
      left.path.localeCompare(right.path),
  );
  return { backups, schemaVersion: 1 };
}

async function backupFindings(
  location: StateLocation,
  verbose: boolean,
): Promise<DoctorFinding[]> {
  const { backups } = await listBackups(location);
  return backups.flatMap((backup) => {
    if (backup.valid && !verbose) {
      return [];
    }
    return [
      backup.valid
        ? finding("VALID_BACKUP", "info", "Backup contains valid full state", {
            path: backup.path,
          })
        : finding(
            "INVALID_BACKUP",
            "warning",
            "Timestamped backup is not valid full global state",
            { path: backup.path },
          ),
    ];
  });
}

export async function doctor(
  location: StateLocation,
  options: DoctorOptions,
): Promise<DoctorOutput> {
  const findings: DoctorFinding[] = [];
  try {
    const stateInfo = await lstat(location.stateFile);
    if (stateInfo.isSymbolicLink()) {
      findings.push(
        finding(
          "SYMLINK_STATE_FILE",
          "warning",
          "Global state is a symbolic link; mutations will refuse it",
          { path: location.stateFile },
        ),
      );
    }
  } catch {
    // The reader supplies the precise missing or I/O finding below.
  }

  findings.push(...(await backupFindings(location, options.verbose === true)));

  try {
    await access(location.codexHome, fsConstants.W_OK | fsConstants.X_OK);
  } catch {
    findings.push(
      finding(
        "ATOMIC_WRITE_NOT_READY",
        "error",
        "Codex home is not writable for same-directory atomic replacement",
        { path: location.codexHome },
      ),
    );
  }

  try {
    await lstat(`${location.stateFile}.codex-project.lock`);
    findings.push(
      finding(
        "STATE_LOCK_PRESENT",
        "warning",
        "A codex-project state lock is present",
        { path: `${location.stateFile}.codex-project.lock` },
      ),
    );
  } catch {
    // No lock is the healthy state.
  }

  try {
    const snapshot = await readStateSnapshot(location);
    findings.push(...(await stateFindings(snapshot, options)));
    if (options.verbose === true) {
      findings.push(
        finding(
          "STATE_READABLE",
          "info",
          "Global state is readable and its recognized sections validate",
          { path: location.stateFile },
        ),
      );
    }
  } catch (error) {
    if (error instanceof StateReadError) {
      findings.push(stateReadFinding(error));
    } else {
      throw error;
    }
  }

  return {
    findings,
    healthy: findings.every(({ severity }) => severity === "info"),
    schemaVersion: 1,
  };
}

function label(value: string, options: HumanFormatOptions): string {
  return styleText(value, { tone: "muted" }, options);
}

function severityTone(severity: DoctorFinding["severity"]): TerminalTone {
  if (severity === "error") {
    return "error";
  }
  if (severity === "warning") {
    return "warning";
  }
  return "info";
}

export function formatDoctor(
  output: DoctorOutput,
  options: HumanFormatOptions = {},
): string {
  const heading = output.healthy ? "Doctor: healthy" : "Doctor: issues found";
  const headingTone: TerminalTone = output.healthy
    ? "success"
    : output.findings.some(({ severity }) => severity === "error")
      ? "error"
      : "warning";
  const renderedHeading = styleText(
    heading,
    { bold: true, tone: headingTone },
    options,
  );
  if (output.findings.length === 0) {
    return `${renderedHeading}\n${styleText("No findings.", { tone: "muted" }, options)}\n`;
  }
  const severityCounts = (["error", "warning", "info"] as const).flatMap(
    (severity) => {
      const count = output.findings.filter(
        (finding) => finding.severity === severity,
      ).length;
      return count === 0
        ? []
        : [
            styleText(
              `${count} ${severity}${count === 1 ? "" : "s"}`,
              { bold: true, tone: severityTone(severity) },
              options,
            ),
          ];
    },
  );
  const blocks = output.findings.map((finding, index) => {
    const tone = severityTone(finding.severity);
    const lines = [
      `${index + 1}. ${styleText(finding.severity.toUpperCase(), { bold: true, tone }, options)} [${styleText(finding.code, { tone }, options)}]`,
      ...finding.message
        .split(/\r?\n/)
        .map((line) => `   ${terminalText(line)}`),
    ];
    if (finding.projectId !== undefined) {
      lines.push(
        `   ${label("Project:", options)} ${styleText(finding.projectId, { bold: true, tone: "id" }, options)}`,
      );
    }
    if (finding.sessionId !== undefined) {
      lines.push(
        `   ${label("Session:", options)} ${styleText(finding.sessionId, { tone: "id" }, options)}`,
      );
    }
    if (finding.path !== undefined) {
      lines.push(`   ${label("Path:", options)} ${folderLink(finding.path, options)}`);
    }
    lines.push(
      `   ${label("Fixable:", options)} ${styleText(finding.fixable ? "yes" : "no", { tone: finding.fixable ? "success" : "muted" }, options)}`,
    );
    if (finding.details !== undefined) {
      lines.push(
        `   ${label("Details:", options)}`,
        ...JSON.stringify(finding.details, null, 2)
          .split("\n")
          .map((line) => `     ${line}`),
      );
    }
    return lines.join("\n");
  });
  return `${renderedHeading}\n${label("Findings:", options)} ${severityCounts.join(", ")}\n\n${blocks.join("\n\n")}\n`;
}

export function formatBackups(
  output: BackupListOutput,
  options: HumanFormatOptions = {},
): string {
  if (output.backups.length === 0) {
    return `${styleText("No backups found.", { tone: "muted" }, options)}\n`;
  }
  const blocks = output.backups.map(
    ({ path: backupPath, size, timestamp, valid }, index) =>
      [
        `${index + 1}. ${styleText(timestamp, { bold: true, tone: "accent" }, options)} [${styleText(valid ? "valid" : "invalid", { tone: valid ? "success" : "error" }, options)}]`,
        `   ${label("Size:", options)} ${styleText(String(size), { bold: true, tone: "folderCount" }, options)} ${size === 1 ? "byte" : "bytes"}`,
        `   ${label("Path:", options)} ${folderLink(backupPath, options)}`,
      ].join("\n"),
  );
  return `${styleText("Backups", { bold: true, tone: "accent" }, options)} (${styleText(String(output.backups.length), { bold: true, tone: "accent" }, options)})\n\n${blocks.join("\n\n")}\n`;
}
