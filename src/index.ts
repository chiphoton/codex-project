export type { CliRuntime } from "./command.js";
export { createCommand, EXIT_CODES, runCli, VERSION } from "./command.js";
export type {
  ProjectCatalog,
  ProjectReference,
  ProjectStatus,
  StaleProjectReference,
  StoredProjectReference,
} from "./domain/model.js";
export type {
  AddPlannerOptions,
  DirectoryInspection,
  FolderAddPlannerOptions,
  FolderPrimaryPlannerOptions,
  FolderRemovePlannerOptions,
  FolderReplacePlannerOptions,
  MutationConflictCode,
  MutationServices,
  RemovePlannerOptions,
  RenamePlannerOptions,
} from "./domain/mutations.js";
export {
  createAddPlanner,
  createFolderAddPlanner,
  createFolderPrimaryPlanner,
  createFolderRemovePlanner,
  createFolderReplacePlanner,
  createRenamePlanner,
  createRemovePlanner,
  MutationConflictError,
} from "./domain/mutations.js";
export {
  createProjectCatalog,
  GlobalStateValidationError,
} from "./domain/model.js";
export type {
  SelectorFailureReason,
  SelectorMatch,
  SelectorResolutionMethod,
  ResolvedProjectSelector,
} from "./domain/selectors.js";
export {
  resolveProjectSelector,
  resolveProjectSelectors,
  SelectorResolutionError,
  SelectorSetResolutionError,
} from "./domain/selectors.js";
export type {
  DoctorFinding,
  ExportProjectV1,
  GlobalState,
  HiddenProjectEntry,
  LocalProject,
  ProjectExportV1,
} from "./domain/schemas.js";
export {
  DoctorFindingSchema,
  ExportProjectV1Schema,
  GlobalStateSchema,
  HiddenProjectEntrySchema,
  HiddenRegistryV1Schema,
  LocalProjectSchema,
  ProjectExportV1Schema,
} from "./domain/schemas.js";
export type {
  PathAdapter,
  PathAdapterOptions,
  PathPlatform,
} from "./platform/path-adapter.js";
export { createPathAdapter } from "./platform/path-adapter.js";
export type {
  DesktopGuardAction,
  DesktopGuardErrorCode,
  DesktopGuardIo,
  DesktopGuardOptions,
  DesktopGuardResult,
  DesktopLifecycle,
  DesktopProcess,
} from "./platform/desktop-guard.js";
export {
  DesktopGuardError,
  satisfyDesktopGuard,
} from "./platform/desktop-guard.js";
export type {
  CommandResult,
  CommandRunner,
} from "./platform/desktop-lifecycle.js";
export {
  createDesktopLifecycle,
  createMacDesktopLifecycle,
  createWindowsDesktopLifecycle,
  runCommand,
} from "./platform/desktop-lifecycle.js";
export type {
  StateLocation,
  StateLocationOptions,
} from "./state/discovery.js";
export { resolveStateLocation } from "./state/discovery.js";
export type {
  ReadStateOptions,
  StateReadErrorCode,
  StateSnapshot,
} from "./state/read.js";
export {
  DEFAULT_MAX_STATE_BYTES,
  readStateSnapshot,
  StateReadError,
} from "./state/read.js";
export type {
  GuardedMutationOptions,
  GuardedMutationResult,
} from "./state/mutation-runner.js";
export { executeGuardedMutation } from "./state/mutation-runner.js";
export type {
  MutationContext,
  MutationPlan,
  MutationPlanner,
  RequiredStateSection,
  StatePreviewOptions,
  StateTransactionErrorCode,
  StateTransactionOptions,
  StateTransactionResult,
  TransactionBoundary,
} from "./state/transaction.js";
export {
  commitStateTransaction,
  previewStateTransaction,
  StateTransactionError,
} from "./state/transaction.js";
