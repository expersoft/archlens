// Public boundary of the core: all that the GUI (and any other consumer) may import from scripts/. By name, never
// `export *`: a new name is a decision (tests/core-boundary.test.mjs). The CLI is part of the core and imports the modules.

// base and store
export { MANIFEST, openStore, resolveBase } from './store/index.mjs';
export { readJson } from './store/folder.mjs';
export { contentVersion } from './store/ops.mjs';
export { subgraphOf } from './store/contract.mjs';
export { docsUnsupported } from './store/errors.mjs';

// model
export { c4KindOf, normalizeModel } from './model.mjs';
export { C4_LABELS, ELEMENT_TYPES, LAYER_LABELS, supportDirection } from './registry.mjs';
export { similarity } from './match.mjs';

// query
export { filterByStatus, resolveView } from './query.mjs';
export { nestingSpec, visualParents } from './query-archimate.mjs';
export { groupOf } from './query-groups.mjs';
export { emptyViewMessage, whereEmptyNote } from './query-where.mjs';
export { formatViewAnswer, viewAnswer } from './query-md.mjs';
export { suggestViews } from './suggest.mjs';
export { explainEdge } from './explain.mjs';

// views and drawing
export { layoutView } from './layout.mjs';
export { CLIENT_SCRIPT_HASH, renderHtml, viewData } from './render.mjs';
export { buildView, drawSummary, drawWhole, resolveFilled, sizeAlerts, viewAlertInfo } from './view-build.mjs';
export { fitsView, isHeavy } from './view-size.mjs';
export { summarizeView, tooLargeNote } from './view-summary.mjs';
export { buildDiagrams } from './build.mjs';

// plan and apply
export { answersOf, isFinal, plan, preview, query, show } from './api.mjs';
export { applyAndDocument, writeNotes } from './apply-flow.mjs';
export { openQuestions, relationshipIds, resolutionKind, validResolution } from './merge.mjs';
export { describeItem } from './merge-report.mjs';
export { annotateView, previewSummary } from './preview.mjs';

// scan
export { scanDir } from './scan/index.mjs';
export { normalizeRepoUrl } from './scan/git.mjs';
export { formatSummary, summarize } from './scan/summary.mjs';
export { toDelta } from './scan/to-delta.mjs';

// documentation
export { checkDocText, lineDiff, plainWikilinks } from './node-doc.mjs';
