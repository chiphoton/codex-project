import type { PathAdapter } from "../platform/path-adapter.js";
import type { ProjectCatalog, ProjectReference } from "./model.js";

export type SelectorResolutionMethod = "id" | "name" | "path";
export type SelectorFailureReason = "ambiguous" | "empty" | "not-found";

export interface SelectorMatch {
  readonly id: string;
  readonly name: string | undefined;
  readonly status: ProjectReference["status"];
}

export interface ResolvedProjectSelector {
  readonly input: string;
  readonly method: SelectorResolutionMethod;
  readonly project: ProjectReference;
}

function toMatch(project: ProjectReference): SelectorMatch {
  return {
    id: project.id,
    name: project.name,
    status: project.status,
  };
}

function describeMatches(matches: readonly SelectorMatch[]): string {
  if (matches.length === 0) {
    return "";
  }
  return ` Matches: ${matches
    .map((match) => `${match.name ?? "<stale>"} (${match.id}, ${match.status})`)
    .join(", ")}.`;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function projectIdKey(value: string): string {
  return UUID_PATTERN.test(value) ? value.toLowerCase() : value;
}

export class SelectorResolutionError extends Error {
  readonly input: string;
  readonly reason: SelectorFailureReason;
  readonly matches: readonly SelectorMatch[];

  constructor(
    input: string,
    reason: SelectorFailureReason,
    matches: readonly SelectorMatch[] = [],
  ) {
    const summary =
      reason === "ambiguous"
        ? `Project selector ${JSON.stringify(input)} is ambiguous.`
        : reason === "empty"
          ? "Project selector must not be empty."
          : `No project matches selector ${JSON.stringify(input)}.`;
    super(`${summary}${describeMatches(matches)}`);
    this.name = "SelectorResolutionError";
    this.input = input;
    this.reason = reason;
    this.matches = matches;
  }
}

export class SelectorSetResolutionError extends Error {
  readonly failures: readonly SelectorResolutionError[];

  constructor(failures: readonly SelectorResolutionError[]) {
    super(failures.map((failure) => failure.message).join("\n"));
    this.name = "SelectorSetResolutionError";
    this.failures = failures;
  }
}

function resolveUnique(
  input: string,
  method: SelectorResolutionMethod,
  matches: readonly ProjectReference[],
): ResolvedProjectSelector {
  if (matches.length === 0) {
    throw new SelectorResolutionError(input, "not-found");
  }
  if (matches.length > 1) {
    throw new SelectorResolutionError(
      input,
      "ambiguous",
      matches.map(toMatch),
    );
  }
  const project = matches[0];
  if (project === undefined) {
    throw new SelectorResolutionError(input, "not-found");
  }
  return { input, method, project };
}

export function resolveProjectSelector(
  catalog: ProjectCatalog,
  input: string,
  paths: PathAdapter,
): ResolvedProjectSelector {
  if (input.length === 0) {
    throw new SelectorResolutionError(input, "empty");
  }

  if (!paths.isPathSelector(input)) {
    const idMatches = UUID_PATTERN.test(input)
      ? catalog.projects.filter(
          (project) => projectIdKey(project.id) === input.toLowerCase(),
        )
      : (catalog.byId.get(input) ?? []);
    if (idMatches.length > 0) {
      return resolveUnique(input, "id", idMatches);
    }

    const nameMatches = catalog.projects.filter(
      (project) => project.name === input,
    );
    return resolveUnique(input, "name", nameMatches);
  }

  const selectorPath = paths.comparisonKey(input);
  const pathMatches = catalog.projects.filter((project) =>
    project.rootPaths.some(
      (rootPath) => paths.comparisonKey(rootPath) === selectorPath,
    ),
  );
  return resolveUnique(input, "path", pathMatches);
}

export function resolveProjectSelectors(
  catalog: ProjectCatalog,
  inputs: readonly string[],
  paths: PathAdapter,
): readonly ResolvedProjectSelector[] {
  const resolved: ResolvedProjectSelector[] = [];
  const failures: SelectorResolutionError[] = [];

  for (const input of inputs) {
    try {
      resolved.push(resolveProjectSelector(catalog, input, paths));
    } catch (error) {
      if (error instanceof SelectorResolutionError) {
        failures.push(error);
      } else {
        throw error;
      }
    }
  }

  if (failures.length > 0) {
    throw new SelectorSetResolutionError(failures);
  }

  const seen = new Set<string>();
  return resolved.filter(({ project }) => {
    const key = projectIdKey(project.id);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
