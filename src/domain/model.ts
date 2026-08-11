import type { JsonObject } from "./json.js";
import { assignedProjectId } from "./relationships.js";
import {
  GlobalStateSchema,
  type HiddenProjectEntry,
  type LocalProject,
} from "./schemas.js";

export type ProjectStatus = "hidden" | "stale" | "visible";

export interface StoredProjectReference {
  readonly status: "hidden" | "visible";
  readonly id: string;
  readonly name: string;
  readonly rootPaths: readonly string[];
  readonly project: LocalProject;
  readonly recordKey: string;
  readonly hiddenEntry?: HiddenProjectEntry;
}

export interface StaleProjectReference {
  readonly status: "stale";
  readonly id: string;
  readonly name: undefined;
  readonly rootPaths: readonly [];
}

export type ProjectReference = StoredProjectReference | StaleProjectReference;

export interface ProjectCatalog {
  /** The exact caller-owned tree. Domain normalization never mutates it. */
  readonly raw: JsonObject;
  readonly projects: readonly ProjectReference[];
  readonly byId: ReadonlyMap<string, readonly ProjectReference[]>;
}

export class GlobalStateValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Global state failed validation:\n${issues.join("\n")}`);
    this.name = "GlobalStateValidationError";
    this.issues = issues;
  }
}

function formatIssue(path: PropertyKey[], message: string): string {
  const location = path.length === 0 ? "<root>" : path.join(".");
  return `${location}: ${message}`;
}

function appendById(
  index: Map<string, ProjectReference[]>,
  project: ProjectReference,
): void {
  const existing = index.get(project.id);
  if (existing === undefined) {
    index.set(project.id, [project]);
    return;
  }
  existing.push(project);
}

function projectIdKey(value: string): string {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : value;
}

export function createProjectCatalog(input: unknown): ProjectCatalog {
  const result = GlobalStateSchema.safeParse(input);
  if (!result.success) {
    throw new GlobalStateValidationError(
      result.error.issues.map((issue) => formatIssue(issue.path, issue.message)),
    );
  }

  const raw = input as JsonObject;
  const state = result.data;
  const projects: ProjectReference[] = [];
  const byId = new Map<string, ProjectReference[]>();
  const knownIds = new Set<string>();

  for (const [recordKey, project] of Object.entries(
    state["local-projects"] ?? {},
  )) {
    const reference: StoredProjectReference = {
      status: "visible",
      id: project.id,
      name: project.name,
      rootPaths: project.rootPaths,
      project,
      recordKey,
    };
    projects.push(reference);
    appendById(byId, reference);
    knownIds.add(projectIdKey(recordKey));
    knownIds.add(projectIdKey(project.id));
  }

  for (const [recordKey, hiddenEntry] of Object.entries(
    state["codex-project"]?.hiddenProjects ?? {},
  )) {
    const project = hiddenEntry.project;
    const reference: StoredProjectReference = {
      status: "hidden",
      id: project.id,
      name: project.name,
      rootPaths: project.rootPaths,
      project,
      recordKey,
      hiddenEntry,
    };
    projects.push(reference);
    appendById(byId, reference);
    knownIds.add(projectIdKey(recordKey));
    knownIds.add(projectIdKey(project.id));
  }

  const staleIds = new Set<string>();
  for (const assignment of Object.values(
    state["thread-project-assignments"] ?? {},
  )) {
    const projectId = assignedProjectId(assignment);
    if (projectId === undefined) {
      continue;
    }
    if (!knownIds.has(projectIdKey(projectId))) {
      staleIds.add(projectId);
    }
  }

  for (const id of staleIds) {
    const reference: StaleProjectReference = {
      status: "stale",
      id,
      name: undefined,
      rootPaths: [],
    };
    projects.push(reference);
    appendById(byId, reference);
  }

  return { raw, projects, byId };
}
