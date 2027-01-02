// Public boundary of the core: all that the GUI (and any other consumer) may import from scripts/. By name, never
// `export *`: a new name is a decision (tests/core-boundary.test.mjs). The CLI is part of the core and imports the modules.

// types: they do not exist at run time, so they are not in the list of names
export type { CodedError } from './coded-error.ts';
export type { Author } from './author.ts';
export type { Answers, Plan } from './merge.ts';
export type { FinalPlan, StoreInfo } from './api.ts';
export type { DiffLine, Docs } from './node-doc.ts';
export type { Change, ChangeKind, PendingQuestion, PlanPreview } from './preview.ts';
export type { ApplyStep, Documented } from './apply-flow.ts';
export type { Notes } from './doc.ts';
export type { OutputName, SavedFile } from './outputs.ts';
export type { BuildError, DeliverOptions, Delivery } from './build.ts';
export type { Inventory } from './scan/index.ts';
export type { Delta, DeltaElement, DeltaRelationship, MergePlan, RawChangelogEntry, RawElement, RawModel, RawRelationship, RawSource, ViewSpec } from './formats.ts';
export type { Model, ModelElement, ModelIssue, ModelRelationship } from './model.ts';
export type { C4Kind, ElementType, Layer, RelationshipType, Status } from './registry.ts';
export type { SpecInput } from './view-ir.ts';
export type { OpenedStore } from './store/index.ts';
export type { ApplyOptions, ApplyResult, Connector, Locator, ObjectConflict, Versioning } from './store/contract.ts';
export { baseVersions } from './store/contract.ts';
export type { Manifest, Snapshot, StoredRelationship, StoreOp } from './store/ops.ts';
export { contentVersion, manifestOf, relationshipsById } from './store/ops.ts';
export { prepareWrite } from './store/prepare.ts';
export type { ObjectChange, PreparedWrite } from './store/prepare.ts';
export { storedSnapshot } from './store/snapshot.ts';
export type { StoredSnapshot } from './store/snapshot.ts';
export type { View } from './query.ts';
export type { ArchimateView, MatrixRow } from './query-archimate.ts';
export type { C4View } from './query-c4.ts';
export type { ElementCard, ViewAnswer } from './query-md.ts';
export type { MapView, ViewSummary } from './view-summary.ts';
export type { BuiltView, DrawnSummary, ViewAlert } from './view-build.ts';
export type { LaidView } from './layout.ts';

// base and store
export { MANIFEST, openStore, resolveBase } from './store/index.ts';
export { initBase } from './store/config.ts';
export { backupsIn, backupSnapshot, renewBackup, sourceParts } from './backup.ts';
export type { BackupCopy } from './backup.ts';
export { filesOutsideBase, writeWhole } from './store/convert.ts';
export { readJson } from './store/folder.ts';
export { isUnreachable, probeStore, unreachableError } from './store/contact.ts';
export { docsUnsupported, storeError } from './store/errors.ts';
export type { StoreError } from './store/errors.ts';

// model
export { c4KindOf, normalizeModel } from './model.ts';
export { C4_LABELS, checkRelationship, ELEMENT_TYPES, LAYER_LABELS, RELATIONSHIP_TYPES, supportDirection } from './registry.ts';
export { aliasKey, findCandidates, similarity } from './match.ts';
export { canonicalRelationship, inferKind, sortParentsFirst } from './canonical.ts';
export { ICONS } from './icons.ts';

// query
export { filterByStatus, resolveView } from './query.ts';
export { nestingSpec, visualParents } from './query-archimate.ts';
export { groupOf } from './query-groups.ts';
export { emptyViewMessage, whereEmptyNote } from './query-where.ts';
export { formatViewAnswer, viewAnswer } from './query-md.ts';
export { suggestViews } from './suggest.ts';
export { explainEdge } from './explain.ts';

// views and drawing
export { layoutView } from './layout.ts';
export { CLIENT_SCRIPT_HASH, hostData, renderHtml } from './render.ts';
export { buildView, drawSummary, drawWhole, resolveFilled, sizeAlerts, viewAlertInfo } from './view-build.ts';
export { fitsView, isHeavy } from './view-size.ts';
export { summarizeView, tooLargeNote } from './view-summary.ts';
export { buildDiagrams } from './build.ts';

// plan and apply
export { answersOf, isFinal, planOn, previewOn, queryOn, showOn } from './api.ts';
export { authorName } from './author.ts';
export { applyAndDocument, refreshDocument, writeNotes } from './apply-flow.ts';
export { objectVersionsOf } from './store/versions.ts';
export { behindAfter, keptOutputs, savedFiles } from './outputs.ts';
export { describe, openQuestions, relationshipIds, resolutionKind, validResolution } from './merge.ts';
export { describeItem } from './merge-report.ts';
export { annotateView, previewSummary } from './preview.ts';

// scan
export { scanDir } from './scan/index.ts';
export { normalizeRepoUrl } from './scan/git.ts';
export { formatSummary, summarize } from './scan/summary.ts';
export { toDelta } from './scan/to-delta.ts';

// documentation
export { checkDocText, lineDiff, plainWikilinks } from './node-doc.ts';

// worker threads
export { CORE_WORKER_ARGV } from './worker-argv.ts';
