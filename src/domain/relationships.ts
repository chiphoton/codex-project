function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assignedProjectId(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (!isRecord(value) || value.projectKind !== "local") {
    return undefined;
  }
  return typeof value.projectId === "string" ? value.projectId : undefined;
}

export function assignmentWorkingDirectory(
  value: unknown,
): string | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  if (typeof value.cwd === "string") {
    return value.cwd;
  }
  return typeof value.path === "string" ? value.path : undefined;
}

export function orderedThreadIds(value: unknown): readonly string[] {
  const candidate = isRecord(value) ? value.threadIds : value;
  return Array.isArray(candidate)
    ? candidate.filter((entry): entry is string => typeof entry === "string")
    : [];
}

export function selectedLocalProjectId(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (!isRecord(value) || value.type !== "local") {
    return undefined;
  }
  return typeof value.projectId === "string" ? value.projectId : undefined;
}
