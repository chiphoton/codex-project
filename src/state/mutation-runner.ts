import {
  satisfyDesktopGuard,
  type DesktopGuardAction,
  type DesktopGuardOptions,
} from "../platform/desktop-guard.js";
import type { PathPlatform } from "../platform/path-adapter.js";
import {
  commitStateTransaction,
  previewStateTransaction,
  type MutationPlanner,
  type StateTransactionResult,
  type TransactionBoundary,
} from "./transaction.js";
import type { StateLocation } from "./discovery.js";

export interface GuardedMutationOptions {
  readonly beforeGuard?: () => Promise<void> | void;
  readonly clock?: () => Date;
  readonly dryRun?: boolean;
  readonly force?: boolean;
  readonly guard: DesktopGuardOptions;
  readonly hook?: (boundary: TransactionBoundary) => Promise<void> | void;
  readonly location: StateLocation;
  readonly onPreview?: (
    result: StateTransactionResult,
  ) => Promise<void> | void;
  readonly planner: MutationPlanner;
  readonly platform?: PathPlatform;
}

export interface GuardedMutationResult extends StateTransactionResult {
  readonly dryRun: boolean;
  readonly guardAction?: DesktopGuardAction;
}

export async function executeGuardedMutation(
  options: GuardedMutationOptions,
): Promise<GuardedMutationResult> {
  const preview = await previewStateTransaction({
    ...(options.force === undefined ? {} : { force: options.force }),
    location: options.location,
    planner: options.planner,
  });
  await options.onPreview?.(preview);
  if (options.dryRun === true) {
    return { ...preview, dryRun: true };
  }

  await options.beforeGuard?.();
  const guard = await satisfyDesktopGuard(options.guard);
  const committed = await commitStateTransaction({
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    ...(options.force === undefined ? {} : { force: options.force }),
    ...(options.hook === undefined ? {} : { hook: options.hook }),
    location: options.location,
    planner: options.planner,
    ...(options.platform === undefined ? {} : { platform: options.platform }),
  });
  return { ...committed, dryRun: false, guardAction: guard.action };
}
