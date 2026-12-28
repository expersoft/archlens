// What npm run same-output compares, apart from what produces it.

/** A page without the script of the diagram and its hash. */
export const withoutClient = html => html.replace(/<script>[\s\S]*?<\/script>/g, '<script></script>').replace(/'sha256-[^']*'/g, "'sha256-'");

/** An item without the text of the script; what the script does ("client/") always counts. Of a page a command wrote, there is the hash of the whole. */
function strip(key, text) {
  if (text === undefined) return text;
  if (key.startsWith('html/')) return withoutClient(text);
  return key.startsWith('cli/') ? text.replace(/^(.* [0-9a-f]{16}) script [0-9a-f]{16}$/gm, '$1') : text;
}

/** The items that differ, or that only one side has, in order. @param {Record<string, string>} a @param {Record<string, string>} b */
export function compare(a, b, { ignoreClient = false } = {}) {
  const text = (side, key) => (ignoreClient ? strip(key, side[key]) : side[key]);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter(k => text(a, k) !== text(b, k));
}
