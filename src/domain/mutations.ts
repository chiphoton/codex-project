import type { JsonObject } from "./json.js";
import type {
  ProjectCatalog,
  ProjectReference,
  StoredProjectReference,
} from "./model.js";
import type { PathAdapter } from "../platform/path-adapter.js";
import type { MutationPlanner } from "../state/transaction.js";
import {
  assignedProjectId,
  selectedLocalProjectId,
} from "./relationships.js";
import {
  resolveProjectSelector,
  resolveProjectSelectors,
} from "./selectors.js";

export interface DirectoryInspection {
  readonly exists: boolean;
  readonly identity: string;
  readonly isDirectory: boolean;
}

export interface MutationServices {
  readonly inspectDirectory: (
    directory: string,
  ) => Promise<DirectoryInspection>;
  readonly now: () => number;
  readonly paths: PathAdapter;
  readonly uuid: () => string;
}

export type MutationConflictCode =
  | "CONFIRMATION_REQUIRED"
  | "DUPLICATE_FOLDER"
  | "FINAL_FOLDER"
  | "FOLDER_NOT_REGISTERED"
  | "FOLDER_OWNED"
  | "INVALID_FOLDER"
  | "INVALID_NAME"
  | "NO_TARGET"
  | "STALE_TARGET";

export class MutationConflictError extends Error {
  readonly code: MutationConflictCode;

  constructor(code: MutationConflictCode, message: string) {
    super(message);
    this.name = "MutationConflictError";
    this.code = code;
  }
}

export interface AddPlannerOptions {
  readonly folders: readonly string[];
  readonly name?: string;
  readonly services: MutationServices;
}

export interface RenamePlannerOptions {
  readonly name: string;
  readonly selector: string;
  readonly services: MutationServices;
}

export interface FolderAddPlannerOptions {
  readonly folders: readonly string[];
  readonly selector: string;
  readonly services: MutationServices;
}

export interface FolderRemovePlannerOptions {
  readonly folders: readonly string[];
  readonly selector: string;
  readonly services: MutationServices;
}

export interface FolderReplacePlannerOptions {
  readonly newFolder: string;
  readonly oldFolder: string;
  readonly selector: string;
  readonly services: MutationServices;
}

export interface FolderPrimaryPlannerOptions {
  readonly folder: string;
  readonly selector: string;
  readonly services: MutationServices;
}

export interface RemovePlannerOptions {
  readonly all?: boolean;
  readonly deep?: boolean;
  readonly selected?: boolean;
  readonly selectors?: readonly string[];
  readonly services: MutationServices;
}

function objectValue(value: unknown): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new MutationConflictError(
      "INVALID_FOLDER",
      "Mutation expected a known object state section",
    );
  }
  return value as JsonObject;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new MutationConflictError(
      "INVALID_FOLDER",
      "Mutation expected a known string-array state section",
    );
  }
  return value;
}

function identityKey(identity: string, paths: PathAdapter): string {
  return paths.comparisonKey(identity);
}

function projectIdEquals(left: string, right: string): boolean {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidPattern.test(left) && uuidPattern.test(right)
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

async function normalizedFolders(
  folders: readonly string[],
  services: MutationServices,
): Promise<Array<{ identityKey: string; path: string }>> {
  if (folders.length === 0) {
    throw new MutationConflictError(
      "INVALID_FOLDER",
      "At least one project folder is required",
    );
  }
  const normalized = await Promise.all(
    folders.map(async (folder) => {
      const normalizedPath = services.paths.normalize(folder);
      const inspection = await services.inspectDirectory(normalizedPath);
      if (!inspection.exists || !inspection.isDirectory) {
        throw new MutationConflictError(
          "INVALID_FOLDER",
          `Project folder is not an existing directory: ${normalizedPath}`,
        );
      }
      return {
        identityKey: identityKey(inspection.identity, services.paths),
        path: normalizedPath,
      };
    }),
  );
  const seen = new Set<string>();
  for (const folder of normalized) {
    if (seen.has(folder.identityKey)) {
      throw new MutationConflictError(
        "DUPLICATE_FOLDER",
        `Folder is repeated through the same filesystem identity: ${folder.path}`,
      );
    }
    seen.add(folder.identityKey);
  }
  return normalized;
}

async function registeredIdentities(
  roots: readonly string[],
  services: MutationServices,
): Promise<readonly string[]> {
  return Promise.all(
    roots.map(async (root) => {
      const inspection = await services.inspectDirectory(root);
      return identityKey(
        inspection.exists ? inspection.identity : root,
        services.paths,
      );
    }),
  );
}

function resolveStoredProject(
  catalog: ProjectCatalog,
  selector: string,
  services: MutationServices,
): StoredProjectReference {
  const target = resolveProjectSelector(catalog, selector, services.paths).project;
  if (target.status === "stale") {
    throw new MutationConflictError(
      "STALE_TARGET",
      `Stale project ${target.id} cannot be mutated`,
    );
  }
  return target;
}

function mutableProjectRecord(
  state: JsonObject,
  target: StoredProjectReference,
): JsonObject {
  if (target.status === "visible") {
    return objectValue(
      objectValue(state["local-projects"])[target.recordKey],
    );
  }
  const registry = objectValue(state["codex-project"]);
  const hiddenProjects = objectValue(registry.hiddenProjects);
  const hiddenEntry = objectValue(hiddenProjects[target.recordKey]);
  return objectValue(hiddenEntry.project);
}

export function createAddPlanner(options: AddPlannerOptions): MutationPlanner {
  let generatedId: string | undefined;
  let generatedTimestamp: number | undefined;
  return async ({ catalog, state }) => {
    const folders = await normalizedFolders(options.folders, options.services);
    const candidateIdentities = new Set(
      folders.map(({ identityKey: key }) => key),
    );
    const identitiesByProject = new Map<string, readonly string[]>();
    for (const project of catalog.projects) {
      if (project.status === "stale") {
        continue;
      }
      const identities = await registeredIdentities(
        project.rootPaths,
        options.services,
      );
      identitiesByProject.set(project.id, identities);
    }
    const hiddenMatches = catalog.projects.filter((project) => {
      if (project.status !== "hidden") {
        return false;
      }
      const identities = identitiesByProject.get(project.id) ?? [];
      return (
        identities.length === candidateIdentities.size &&
        identities.every((key) => candidateIdentities.has(key))
      );
    });
    if (hiddenMatches.length > 1) {
      throw new MutationConflictError(
        "FOLDER_OWNED",
        "Folder set matches more than one hidden project",
      );
    }
    const hiddenMatch = hiddenMatches[0];

    for (const project of catalog.projects) {
      if (project.status === "stale" || project === hiddenMatch) {
        continue;
      }
      const identities = identitiesByProject.get(project.id) ?? [];
      const collision = identities.find((key) => candidateIdentities.has(key));
      if (collision !== undefined) {
        throw new MutationConflictError(
          "FOLDER_OWNED",
          `Folder is already owned by ${project.name} (${project.id})`,
        );
      }
    }

    const name =
      options.name ??
      hiddenMatch?.name ??
      options.services.paths.basename(folders[0]?.path ?? "");
    if (name.trim().length === 0) {
      throw new MutationConflictError(
        "INVALID_NAME",
        "Project name must not be empty or whitespace-only",
      );
    }

    const nextState = structuredClone(state) as JsonObject;
    const localProjects = objectValue(nextState["local-projects"]);
    const projectOrder = stringArray(nextState["project-order"]);
    if (hiddenMatch?.status === "hidden") {
      const restored = structuredClone(hiddenMatch.project) as JsonObject;
      if (options.name !== undefined && options.name !== restored.name) {
        restored.name = name;
        restored.updatedAt = options.services.now();
      }
      localProjects[hiddenMatch.id] = restored;
      const registry = objectValue(nextState["codex-project"]);
      const hiddenProjects = objectValue(registry.hiddenProjects);
      delete hiddenProjects[hiddenMatch.recordKey];

      const existingOrderIndex = projectOrder.findIndex(
        (id) => id.toLowerCase() === hiddenMatch.id.toLowerCase(),
      );
      if (existingOrderIndex !== -1) {
        projectOrder.splice(existingOrderIndex, 1);
      }
      const hiddenMetadata = hiddenMatch.hiddenEntry as JsonObject;
      const priorPosition = hiddenMetadata.priorSidebarPosition;
      const insertionIndex =
        typeof priorPosition === "number" && Number.isInteger(priorPosition)
          ? Math.max(0, Math.min(priorPosition, projectOrder.length))
          : 0;
      projectOrder.splice(insertionIndex, 0, hiddenMatch.id);
      if (hiddenMetadata.wasPinned === true) {
        const pinned = stringArray(nextState["pinned-project-ids"]);
        if (!pinned.some((id) => id.toLowerCase() === hiddenMatch.id.toLowerCase())) {
          pinned.push(hiddenMatch.id);
        }
      }
      return {
        nextState,
        preview: [`Restore ${name} (${hiddenMatch.id}) from hidden projects`],
      };
    }

    generatedId ??= options.services.uuid();
    generatedTimestamp ??= options.services.now();
    const id = generatedId;
    const timestamp = generatedTimestamp;
    localProjects[id] = {
      createdAt: timestamp,
      id,
      name,
      rootPaths: folders.map(({ path }) => path),
      updatedAt: timestamp,
    };
    projectOrder.unshift(id);
    return {
      nextState,
      preview: [`Add ${name} (${id}) with ${folders.length} folder(s)`],
    };
  };
}

export function createRenamePlanner(
  options: RenamePlannerOptions,
): MutationPlanner {
  return ({ catalog, state }) => {
    if (options.name.trim().length === 0) {
      throw new MutationConflictError(
        "INVALID_NAME",
        "Project name must not be empty or whitespace-only",
      );
    }
    const target = resolveProjectSelector(
      catalog,
      options.selector,
      options.services.paths,
    ).project;
    if (target.status === "stale") {
      throw new MutationConflictError(
        "STALE_TARGET",
        `Stale project ${target.id} cannot be renamed`,
      );
    }

    const nextState = structuredClone(state) as JsonObject;
    const container =
      target.status === "visible"
        ? objectValue(nextState["local-projects"])
        : objectValue(
            objectValue(nextState["codex-project"]).hiddenProjects,
          );
    const record = objectValue(container[target.recordKey]);
    const project =
      target.status === "visible" ? record : objectValue(record.project);
    if (project.name === options.name) {
      return {
        nextState,
        preview: [`${options.name} (${target.id}) already has that name`],
      };
    }
    project.name = options.name;
    project.updatedAt = options.services.now();
    const duplicate = catalog.projects.some(
      (candidate) =>
        candidate.status !== "stale" &&
        candidate.id !== target.id &&
        candidate.name === options.name,
    );
    return {
      nextState,
      preview: [
        `Rename ${target.name} (${target.id}) to ${options.name}`,
        ...(duplicate
          ? ["Warning: the new name is shared by another project"]
          : []),
      ],
    };
  };
}

export function createFolderAddPlanner(
  options: FolderAddPlannerOptions,
): MutationPlanner {
  return async ({ catalog, state }) => {
    const target = resolveStoredProject(
      catalog,
      options.selector,
      options.services,
    );
    const folders = await normalizedFolders(options.folders, options.services);
    const ownIdentities = new Set(
      await registeredIdentities(target.rootPaths, options.services),
    );

    for (const project of catalog.projects) {
      if (project.status === "stale" || project.id === target.id) {
        continue;
      }
      const identities = new Set(
        await registeredIdentities(project.rootPaths, options.services),
      );
      const collision = folders.find(({ identityKey: key }) => identities.has(key));
      if (collision !== undefined) {
        throw new MutationConflictError(
          "FOLDER_OWNED",
          `Folder ${collision.path} is already owned by ${project.name} (${project.id})`,
        );
      }
    }

    const additions = folders.filter(
      ({ identityKey: key }) => !ownIdentities.has(key),
    );
    const nextState = structuredClone(state) as JsonObject;
    const project = mutableProjectRecord(nextState, target);
    if (additions.length === 0) {
      return {
        nextState,
        preview: [`All requested folders already belong to ${target.name} (${target.id})`],
      };
    }
    const roots = stringArray(project.rootPaths);
    roots.push(...additions.map(({ path: folderPath }) => folderPath));
    project.updatedAt = options.services.now();
    return {
      nextState,
      preview: [
        `Add ${additions.length} folder(s) to ${target.name} (${target.id})`,
      ],
    };
  };
}

export function createFolderRemovePlanner(
  options: FolderRemovePlannerOptions,
): MutationPlanner {
  return ({ catalog, state }) => {
    const target = resolveStoredProject(
      catalog,
      options.selector,
      options.services,
    );
    if (options.folders.length === 0) {
      throw new MutationConflictError(
        "FOLDER_NOT_REGISTERED",
        "At least one folder must be removed",
      );
    }
    const requested = [
      ...new Set(
        options.folders.map((folder) => options.services.paths.normalize(folder)),
      ),
    ];
    const indices = requested.map((folder) => {
      const index = target.rootPaths.findIndex((root) =>
        options.services.paths.equals(root, folder),
      );
      if (index === -1) {
        throw new MutationConflictError(
          "FOLDER_NOT_REGISTERED",
          `Folder is not registered to ${target.name} (${target.id}): ${folder}`,
        );
      }
      return index;
    });
    if (target.rootPaths.length - new Set(indices).size < 1) {
      throw new MutationConflictError(
        "FINAL_FOLDER",
        `Cannot remove the final folder from ${target.name} (${target.id})`,
      );
    }

    const removed = new Set(indices);
    const nextState = structuredClone(state) as JsonObject;
    const project = mutableProjectRecord(nextState, target);
    const roots = stringArray(project.rootPaths);
    project.rootPaths = roots.filter((_, index) => !removed.has(index));
    project.updatedAt = options.services.now();
    return {
      nextState,
      preview: [
        `Remove ${removed.size} folder(s) from ${target.name} (${target.id})`,
      ],
    };
  };
}

export function createFolderReplacePlanner(
  options: FolderReplacePlannerOptions,
): MutationPlanner {
  return async ({ catalog, state }) => {
    const target = resolveStoredProject(
      catalog,
      options.selector,
      options.services,
    );
    const oldFolder = options.services.paths.normalize(options.oldFolder);
    const oldIndex = target.rootPaths.findIndex((root) =>
      options.services.paths.equals(root, oldFolder),
    );
    if (oldIndex === -1) {
      throw new MutationConflictError(
        "FOLDER_NOT_REGISTERED",
        `Folder is not registered to ${target.name} (${target.id}): ${oldFolder}`,
      );
    }
    const replacement = (
      await normalizedFolders([options.newFolder], options.services)
    )[0];
    if (replacement === undefined) {
      throw new MutationConflictError(
        "INVALID_FOLDER",
        "Replacement folder is required",
      );
    }

    for (const project of catalog.projects) {
      if (project.status === "stale") {
        continue;
      }
      const identities = await registeredIdentities(
        project.rootPaths,
        options.services,
      );
      const collision = identities.some(
        (key, index) =>
          key === replacement.identityKey &&
          !(project.id === target.id && index === oldIndex),
      );
      if (collision) {
        throw new MutationConflictError(
          "FOLDER_OWNED",
          `Replacement folder is already owned by ${project.name} (${project.id})`,
        );
      }
    }

    const nextState = structuredClone(state) as JsonObject;
    const project = mutableProjectRecord(nextState, target);
    const roots = stringArray(project.rootPaths);
    roots[oldIndex] = replacement.path;
    project.updatedAt = options.services.now();
    return {
      nextState,
      preview: [
        `Replace ${target.rootPaths[oldIndex]} with ${replacement.path} in ${target.name} (${target.id})`,
      ],
    };
  };
}

export function createFolderPrimaryPlanner(
  options: FolderPrimaryPlannerOptions,
): MutationPlanner {
  return ({ catalog, state }) => {
    const target = resolveStoredProject(
      catalog,
      options.selector,
      options.services,
    );
    const folder = options.services.paths.normalize(options.folder);
    const index = target.rootPaths.findIndex((root) =>
      options.services.paths.equals(root, folder),
    );
    if (index === -1) {
      throw new MutationConflictError(
        "FOLDER_NOT_REGISTERED",
        `Folder is not registered to ${target.name} (${target.id}): ${folder}`,
      );
    }

    const nextState = structuredClone(state) as JsonObject;
    if (index === 0) {
      return {
        nextState,
        preview: [`${folder} is already primary for ${target.name} (${target.id})`],
      };
    }
    const project = mutableProjectRecord(nextState, target);
    const roots = stringArray(project.rootPaths);
    const [primary] = roots.splice(index, 1);
    if (primary !== undefined) {
      roots.unshift(primary);
    }
    project.updatedAt = options.services.now();
    return {
      nextState,
      preview: [`Make ${folder} primary for ${target.name} (${target.id})`],
    };
  };
}

function removeIdFromArray(values: string[], projectId: string): void {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    if (value !== undefined && projectIdEquals(value, projectId)) {
      values.splice(index, 1);
    }
  }
}

function resolveRemoveTargets(
  catalog: ProjectCatalog,
  state: JsonObject,
  options: RemovePlannerOptions,
): readonly ProjectReference[] {
  const selectors = options.selectors ?? [];
  const modes = [selectors.length > 0, options.all === true, options.selected === true].filter(
    Boolean,
  ).length;
  if (modes !== 1) {
    throw new MutationConflictError(
      "NO_TARGET",
      "Remove requires selectors, --selected, or --all, but not a combination",
    );
  }

  let targets: readonly ProjectReference[];
  if (options.all === true) {
    targets = catalog.projects.filter(
      ({ status }) =>
        status === "visible" || (options.deep === true && status === "hidden"),
    );
  } else if (options.selected === true) {
    const selected = selectedLocalProjectId(state["selected-project"]);
    if (selected === undefined) {
      throw new MutationConflictError(
        "NO_TARGET",
        "Desktop does not have a selected local project",
      );
    }
    targets = [
      resolveProjectSelector(catalog, selected, options.services.paths).project,
    ];
  } else {
    targets = resolveProjectSelectors(
      catalog,
      selectors,
      options.services.paths,
    ).map(({ project }) => project);
  }

  const stale = targets.find(({ status }) => status === "stale");
  if (stale !== undefined) {
    throw new MutationConflictError(
      "STALE_TARGET",
      `Stale project ${stale.id} cannot be removed directly; use doctor repair`,
    );
  }
  return targets;
}

export function createRemovePlanner(
  options: RemovePlannerOptions,
): MutationPlanner {
  return ({ catalog, state }) => {
    const targets = resolveRemoveTargets(catalog, state, options);
    const nextState = structuredClone(state) as JsonObject;
    const localProjects = objectValue(nextState["local-projects"]);
    const order = stringArray(nextState["project-order"]);
    const pinned = stringArray(nextState["pinned-project-ids"]);
    const assignments = objectValue(nextState["thread-project-assignments"]);
    const projectless = stringArray(nextState["projectless-thread-ids"]);
    const sessionOrders = objectValue(
      nextState["sidebar-project-thread-orders"],
    );
    const originalOrder = [...order];
    const preview: string[] = [];

    for (const target of targets) {
      if (target.status === "stale") {
        continue;
      }
      if (options.deep !== true && target.status === "hidden") {
        preview.push(`${target.name} (${target.id}) is already hidden`);
        continue;
      }

      if (options.deep === true) {
        if (target.status === "visible") {
          delete localProjects[target.recordKey];
        } else {
          const registry = objectValue(nextState["codex-project"]);
          const hiddenProjects = objectValue(registry.hiddenProjects);
          delete hiddenProjects[target.recordKey];
        }
        for (const [sessionId, assignment] of Object.entries(assignments)) {
          const projectId = assignedProjectId(assignment);
          if (
            projectId !== undefined &&
            projectIdEquals(projectId, target.id)
          ) {
            delete assignments[sessionId];
            if (!projectless.includes(sessionId)) {
              projectless.push(sessionId);
            }
          }
        }
        for (const projectId of Object.keys(sessionOrders)) {
          if (projectIdEquals(projectId, target.id)) {
            delete sessionOrders[projectId];
          }
        }
        preview.push(`Deep-remove ${target.name} (${target.id})`);
      } else {
        let registry = nextState["codex-project"];
        if (registry === undefined) {
          registry = { hiddenProjects: {}, schemaVersion: 1 };
          nextState["codex-project"] = registry;
        }
        const registryObject = objectValue(registry);
        const hiddenProjects = objectValue(registryObject.hiddenProjects);
        const priorSidebarPosition = originalOrder.findIndex((id) =>
          projectIdEquals(id, target.id),
        );
        hiddenProjects[target.id] = {
          hiddenAt: options.services.now(),
          priorSidebarPosition:
            priorSidebarPosition === -1 ? null : priorSidebarPosition,
          project: structuredClone(target.project) as JsonObject,
          wasPinned: pinned.some((id) => projectIdEquals(id, target.id)),
        };
        delete localProjects[target.recordKey];
        preview.push(`Hide ${target.name} (${target.id})`);
      }

      removeIdFromArray(order, target.id);
      removeIdFromArray(pinned, target.id);
      const selected = selectedLocalProjectId(nextState["selected-project"]);
      if (selected !== undefined && projectIdEquals(selected, target.id)) {
        delete nextState["selected-project"];
      }
    }
    return { nextState, preview };
  };
}
