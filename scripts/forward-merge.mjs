#!/usr/bin/env node
// Brings develop-v2 (0.x, fixes only) into next (v1) in one command: a real merge, with the files where the two lines always
// diverge (version, plugin manifests, archlens-ask, changelog) solved by rule. No push, no PR. See CONTRIBUTING.md.

/** package.json or package-lock.json text with the package version (and nothing else) replaced. */
export function withVersion(text, version) {
  const json = JSON.parse(text);
  json.version = version;
  if (json.packages?.['']) json.packages[''].version = version;
  return `${JSON.stringify(json, null, 2)}\n`;
}

const SECTION = /^## \[(\d[^\]]*)\]/;
const LINK = /^\[(\d[^\]]*)\]: /;

/** The versions of `lines` in order, each with its [start, end) lines. */
function blocks(lines, re) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    let end = i + 1;
    if (re === SECTION) while (end < lines.length && !lines[end].startsWith('## ') && !/^\[[^\]]+\]: /.test(lines[end])) end++;
    out.push({ version: m[1], start: i, end });
  }
  return out;
}

/**
 * `ours` plus the closed version sections (and their links) that only `theirs` has, each right above the section that
 * follows it in `theirs`. "[Não lançado]" of `theirs` stays out: its entries arrive with the release that closes them.
 */
export function mergeChangelog(ours, theirs) {
  const lines = ours.split('\n');
  const from = theirs.split('\n');
  for (const re of [SECTION, LINK]) {
    let next = null; // the version that follows in theirs, already in lines
    for (const b of blocks(from, re).reverse()) {
      const mine = blocks(lines, re);
      if (!mine.some(m => m.version === b.version)) {
        const anchor = mine.find(m => m.version === next) ?? { start: mine.at(-1)?.end ?? lines.length };
        lines.splice(anchor.start, 0, ...from.slice(b.start, b.end));
      }
      next = b.version;
    }
  }
  return lines.join('\n');
}
