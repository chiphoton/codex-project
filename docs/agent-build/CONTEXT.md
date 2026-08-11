# Codex Project Metadata

This context describes the local-project and session-relationship concepts that
`codex-project` exposes from Codex Desktop's private metadata.

## Language

**Local project**:
A named, identified collection of one or more ordered local folder roots in
Codex Desktop. Its first root is the primary folder.
_Avoid_: Workspace, repository

**Visible project**:
A local project present in Desktop's project collection and eligible to appear
in the sidebar.
_Avoid_: Active project

**Hidden project**:
A local project retained in the tool-owned registry after shallow removal, with
its session relationships intentionally preserved.
_Avoid_: Deleted project, stale project

**Stale project reference**:
A synthetic project identity inferred from a session assignment whose project ID
exists in neither the visible collection nor the hidden registry.
_Avoid_: Hidden project, orphan project

**Project selector**:
An exact project ID, unique exact name, or unique exact normalized root path used
to identify one local project.
_Avoid_: Search query, fuzzy match

**Projectless session**:
A session explicitly recorded as having no local-project assignment.
_Avoid_: Stale session, deleted session
