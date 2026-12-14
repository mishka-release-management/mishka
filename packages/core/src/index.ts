/** All release logic lives in this package; the CLI and the App only call it. */
export const CORE_PACKAGE = '@mishka/core';
export * from './config/index.js';
export {
  addSubIssue,
  createIssue,
  getIssue,
  listComments,
  listSubIssues,
  postComment,
  updateIssueBody,
} from './github/adapters/issues.js';
export type { Issue, IssueComment, IssueRef } from './github/adapters/issues.js';
export { selfManagedTokenAuth } from './github/auth.js';
export type { AuthStrategy, GhRunner, SelfManagedAuthOptions } from './github/auth.js';
export { createGitHubClient } from './github/client.js';
export type { CallCounts, GitHubClient, GitHubClientOptions } from './github/client.js';
export { GitHubApiError, GitHubAuthError } from './github/errors.js';
export type { RateLimit } from './github/errors.js';
export { GitHubConflictError } from './github/errors.js';
export { noopLogger } from './logger.js';
export type { Logger } from './logger.js';
export { suggestMetaRepoName, type MetaRepoNaming } from './config/naming.js';
export {
  isRepoFullName,
  PLACEHOLDER_APPROVER,
  renderCentralConfig,
  type ScaffoldAnswers,
} from './config/scaffold.js';
export {
  addTopic,
  createRepo,
  downloadTarball,
  getBranchHead,
  getDefaultBranch,
  getDefaultBranchHead,
  hasTopic,
  listTree,
  META_REPO_TOPIC,
} from './github/adapters/repos.js';
export type { EnsuredRepo, NewRepo, TreeEntry } from './github/adapters/repos.js';
export { viewerLogin } from './github/adapters/users.js';
export { originRepo, parseGitHubRemote, type GitRunner } from './github/remote.js';
export { checkPermissions, REQUIRED_PERMISSIONS } from './github/permissions.js';
export type {
  Permission,
  PermissionCheck,
  PermissionReport,
  RepoPermissions,
  TokenIdentity,
} from './github/permissions.js';
export {
  DamagedSectionError,
  parseSections,
  readSection,
  writeSection,
} from './render/sections.js';
export type { Section } from './render/sections.js';
export { mergeCheckboxState, readItems, rerenderSection } from './render/checkboxes.js';
export type { ChecklistItem } from './render/checkboxes.js';
export {
  AuditEventCorruptError,
  auditEventJsonSchemas,
  AuditEventV1,
  isOwner,
  isTrusted,
  normalizeLogin,
  parseEventComment,
  readEvents,
  readIssueEvents,
  renderEventComment,
  trustFrom,
} from './state/events.js';
export type {
  AuditEvent,
  EventTrust,
  IgnoredComment,
  PostedEvent,
  ReadEvents,
} from './state/events.js';
export {
  ManifestCorruptError,
  ManifestV1,
  parseManifest,
  serializeManifest,
  writeManifest,
  type Manifest,
} from './state/manifest.js';
export { renderIssueBody, renderSections, sectionOrder } from './render/render.js';
export type {
  CheckboxItem,
  DeployView,
  GatesView,
  IssueKind,
  IssueViews,
  PrechecksView,
  ReleaseView,
  RenderedSection,
  TestingView,
} from './render/render.js';
export { hookJsonSchemas, HookInputV1, HookResultV1 } from './prechecks/contract.js';
export type { HookInput, HookResult } from './prechecks/contract.js';
export { hookChecklistLine, hookEvent, runHook } from './prechecks/hooks.js';
export { redact } from './prechecks/redact.js';
export type { HookCommand, HookOutcome, RunHookOptions } from './prechecks/hooks.js';
export { buildDeployView, type DeployItemState } from './render/deploy-checklist.js';
export { parseHookInput } from './prechecks/contract.js';
export { sampleHookInput, type SampleHookOptions } from './prechecks/sample.js';
export { gateId, gatesFor } from './gates/model.js';
export type { CommandGate, Gate, SignoffGate } from './gates/model.js';
export { tickersFromEditHistory, type TickerOf } from './gates/attribution.js';
export { evaluateGates, type EvaluateGatesOptions, type GateState } from './gates/evaluate.js';
export { buildGatesView } from './render/gates.js';
export { IssueConflictError, UnpostedEventsError, updateIssueGuarded } from './release/guard.js';
export type { IssueChange } from './release/guard.js';
export {
  APP_EVENTS,
  APP_HOMEPAGE,
  APP_PERMISSIONS,
  appManifest,
  appManifestYaml,
  type AppManifest,
  type AppManifestOptions,
} from './app/manifest.js';
export {
  createAppFromManifest,
  UnusableAppError,
  type CreatedApp,
} from './github/adapters/apps.js';
export { anonymousAuth } from './github/auth.js';
export { createTag, TagConflictError } from './github/adapters/tags.js';
export { listWorkflowRuns, listWorkflowRunsSince } from './github/adapters/runs.js';
export type { WorkflowRun } from './github/adapters/runs.js';
export { compareRefs } from './github/adapters/compare.js';
export type { ChangedFile, ComparedCommit, Comparison } from './github/adapters/compare.js';
export { closeIssue, listOpenIssues } from './github/adapters/issues.js';
export type { CloseReason } from './github/adapters/issues.js';
export { AUDIT_EVENT_TYPES, eventText } from './state/events.js';
export {
  AmbiguousReleaseError,
  findOpenRelease,
  NoOpenReleaseError,
  type OpenRelease,
} from './release/find.js';
export {
  releaseStatus,
  releaseStatusJsonSchemas,
  ReleaseStatusV1,
  type ReleaseStatus,
} from './release/status.js';
export { listPullsBetween } from './github/adapters/pulls.js';
export type { Pull, PullsBetween } from './github/adapters/pulls.js';
export type {
  BuiltinPrecheck,
  PrecheckContext,
  PrecheckItem,
  PrecheckOutput,
} from './prechecks/builtin/check.js';
export { BUILTIN_PRECHECKS } from './prechecks/builtin/index.js';
export {
  runBuiltinPrechecks,
  toPrechecksView,
  type RepoPrechecks,
  type RunPrechecksOptions,
} from './prechecks/builtin/run.js';
export { getFileText } from './github/adapters/contents.js';
export { latestReleaseTag } from './github/adapters/tags.js';
export { listPullsMergedSince } from './github/adapters/pulls.js';
export { buildTestingInventory, type TestingInventoryOptions } from './testing/inventory.js';
export { isSemanticVersion } from './github/adapters/tags.js';
export {
  findRelease,
  OPEN_OPERATIONS,
  OpenFailedError,
  openRelease,
  planRelease,
  ReleaseAlreadyOpenError,
  type OpenedRelease,
  type OpenOperationName,
  type OpenOperationResult,
  type OpenReleaseOptions,
  type PlanReleaseOptions,
  type ReleasePlan,
} from './release/open.js';
export { ReleaseUsageError, type GateReport } from './release/record.js';
export { GatesOpenError } from './release/gate-check.js';
export {
  recordPassedGates,
  type PassedGates,
  type RecordPassedOptions,
} from './release/record-passed.js';
export { promoteRelease, type PromotedRelease, type PromoteOptions } from './release/promote.js';
export { waiveGate, type WaivedGate, type WaiveOptions } from './release/waive.js';
export {
  syncDeploys,
  type PendingRun,
  type SyncDeploysOptions,
  type SyncedDeploys,
  type SyncedRun,
} from './release/sync.js';
export { reviseManifest, type RevisedManifest, type ReviseOptions } from './release/revise.js';
export {
  releaseTagName,
  tagRevision,
  tagShipped,
  type CreatedTag,
  type TagOptions,
} from './release/tags.js';
export {
  postReleaseBackmerge,
  type MissingBackmerge,
  type PostReleaseBackmerge,
  type PostReleaseBackmergeOptions,
} from './release/post-release.js';
export {
  refreshMovedRepos,
  type RefreshedRepos,
  type RefreshReposOptions,
} from './release/refresh-repos.js';
export { refreshRelease, type RefreshedRelease, type RefreshOptions } from './release/refresh.js';
export {
  CLOSE_OPERATIONS,
  CloseFailedError,
  closeRelease,
  DeployInProgressError,
  DeployNotVerifiedError,
  type CloseOperationName,
  type CloseOperationResult,
  type ClosedRelease,
  type CloseOptions,
  type UnverifiedDeploy,
} from './release/close.js';
export {
  CANCEL_OPERATIONS,
  cancelRelease,
  type CancelledRelease,
  type CancelOperationName,
  type CancelOptions,
} from './release/cancel.js';
export {
  appBotLogin,
  appClientFromEnv,
  appInstallationAuth,
  appJwt,
  appJwtAuth,
  installationForRepo,
  type AppClientOptions,
  type AppCredentials,
  type AppInstallationAuthOptions,
} from './github/app-auth.js';
export {
  createMetaRepoIndex,
  releasesForRepo,
  type ListedRelease,
  type MetaRepoEntry,
  type MetaRepoIndex,
  type MetaRepoIndexOptions,
} from './app/meta-repos.js';
export {
  protectionDecision,
  protectionRecord,
  type EnvironmentGates,
  type ProtectionDecision,
  type ProtectionRecord,
  type ProtectionRequest,
  type RecordedManifest,
  type RecordedRepo,
} from './release/protection.js';
export {
  checkAppInstallations,
  type AppInstallationReport,
  type AppRepoInstallation,
  type MissingAppPermission,
} from './app/installations.js';
export {
  applySandbox,
  missingSandboxScopes,
  NEW_ORG_URL,
  planSandbox,
  SANDBOX_SCOPES,
  SANDBOX_TOPIC,
  sandboxBlueprint,
  SandboxError,
} from './sandbox/index.js';
export type {
  AppliedSandbox,
  AppliedStep,
  PlanOptions,
  SandboxBlueprint,
  SandboxPlan,
  SandboxStep,
  StepResult,
} from './sandbox/index.js';
export { viewerIdentity, type ViewerIdentity } from './github/adapters/users.js';
