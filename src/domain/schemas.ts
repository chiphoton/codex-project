import { z } from "zod";
import { JsonObjectSchema, JsonValueSchema } from "./json.js";

export const ProjectIdSchema = z.string().min(1);
export const SessionIdSchema = z.string().min(1);

export const LocalProjectSchema = z.looseObject({
  id: ProjectIdSchema,
  name: z.string(),
  rootPaths: z.array(z.string().min(1)).min(1),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export const HiddenProjectEntrySchema = z.looseObject({
  project: LocalProjectSchema,
  hiddenAt: z.number().int().nonnegative(),
});

export const HiddenRegistryV1Schema = z.looseObject({
  schemaVersion: z.literal(1),
  hiddenProjects: z.record(z.string(), HiddenProjectEntrySchema),
});

const StringArraySchema = z.array(z.string());
const JsonRecordSchema = z.record(z.string(), JsonValueSchema);

export const ThreadProjectAssignmentSchema = z.union([
  ProjectIdSchema,
  z.looseObject({
    projectKind: z.literal("local"),
    projectId: ProjectIdSchema,
    cwd: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
    pendingCoreUpdate: z.boolean().optional(),
  }),
]);

export const SidebarProjectThreadOrderSchema = z.union([
  StringArraySchema,
  z.looseObject({
    threadIds: StringArraySchema,
  }),
]);

const KnownGlobalStateSchema = z.looseObject({
  "local-projects": z
    .record(z.string(), LocalProjectSchema)
    .optional(),
  "project-order": StringArraySchema.optional(),
  "selected-project": JsonValueSchema.optional(),
  "pinned-project-ids": StringArraySchema.optional(),
  "thread-project-assignments": z
    .record(SessionIdSchema, ThreadProjectAssignmentSchema)
    .optional(),
  "projectless-thread-ids": StringArraySchema.optional(),
  "sidebar-project-thread-orders": z
    .record(ProjectIdSchema, SidebarProjectThreadOrderSchema)
    .optional(),
  "thread-workspace-root-hints": JsonRecordSchema.optional(),
  "thread-writable-roots": JsonRecordSchema.optional(),
  "thread-projectless-output-directories": JsonRecordSchema.optional(),
  "electron-persisted-atom-state": JsonValueSchema.optional(),
  "codex-project": HiddenRegistryV1Schema.optional(),
});

export const GlobalStateSchema = z.intersection(
  JsonObjectSchema,
  KnownGlobalStateSchema,
);

export const ExportProjectV1Schema = z.looseObject({
  project: LocalProjectSchema,
  visibility: z.enum(["visible", "hidden"]),
  sidebarPosition: z.number().int().nonnegative().nullable(),
  pinned: z.boolean(),
  wasSelected: z.boolean(),
  hiddenRegistryEntry: HiddenProjectEntrySchema.nullable(),
  threadProjectAssignments: z.record(SessionIdSchema, ProjectIdSchema),
  sidebarProjectThreadOrder: StringArraySchema,
  sessionIndexMetadata: JsonRecordSchema,
  threadWorkspaceRootHints: JsonRecordSchema,
  threadWritableRoots: JsonRecordSchema,
  threadProjectlessOutputDirectories: JsonRecordSchema,
  scopedUiStateFragments: z.array(JsonValueSchema),
});

export const ProjectExportV1Schema = z.looseObject({
  format: z.literal("codex-project-export"),
  schemaVersion: z.literal(1),
  createdAt: z.iso.datetime({ offset: true }),
  projects: z.array(ExportProjectV1Schema),
});

export const DoctorFindingSeveritySchema = z.enum([
  "info",
  "warning",
  "error",
]);

export const DoctorFindingSchema = z.looseObject({
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  severity: DoctorFindingSeveritySchema,
  message: z.string().min(1),
  fixable: z.boolean(),
  projectId: ProjectIdSchema.optional(),
  sessionId: SessionIdSchema.optional(),
  path: z.string().optional(),
  details: JsonObjectSchema.optional(),
});

export type DoctorFinding = z.infer<typeof DoctorFindingSchema>;
export type ExportProjectV1 = z.infer<typeof ExportProjectV1Schema>;
export type GlobalState = z.infer<typeof GlobalStateSchema>;
export type HiddenProjectEntry = z.infer<typeof HiddenProjectEntrySchema>;
export type LocalProject = z.infer<typeof LocalProjectSchema>;
export type ProjectExportV1 = z.infer<typeof ProjectExportV1Schema>;
