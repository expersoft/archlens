// Which repositories a base may read with the server's credentials (plan.repositories), on a server with login: address by
// address, or by the beginning of it ("https://github.com/empresa/loja-*").

/** base, or "*" for all → addresses, each whole or ending in "*". */
export type RepoRules = Record<string, string[]>;

/** An address taken apart, or null when it may lead git elsewhere than it says (dot segments, escapes, credentials…). */
function parse(url: string): { site: string; path: string } | null {
  if (/[\\%?#\s]/.test(url)) return null;
  let site: string, path: string;
  const scp = /^([\w.-]+)@([\w.-]+):(?!\/\/)(.+)$/.exec(url);
  if (scp) {
    // "git@h:/x" is ssh://git@h/x; "git@h:x" starts at the home of the account, and may be another repository
    const [, user, host, at] = scp, root = at.startsWith('/');
    site = `${root ? 'ssh://' : ''}${user}@${host.toLowerCase()}`; path = root ? at.slice(1) : at;
  }
  else {
    const m = /^(https|ssh):\/\/(?:([\w.-]+)@)?([^/@]+)\/(.*)$/i.exec(url);
    if (!m) return null;
    const scheme = m[1].toLowerCase();
    if (scheme === 'https' && m[2] !== undefined) return null;
    const host = m[3].toLowerCase().replace(scheme === 'https' ? /:443$/ : /:22$/, '');
    site = `${scheme}://${m[2] === undefined ? '' : `${m[2]}@`}${host}`; path = m[4];
  }
  const clean = path.replace(/\/$/, '').replace(/\.git$/, '');
  return clean.split('/').some((s, i, all) => s === '.' || s === '..' || (s === '' && i < all.length - 1)) ? null : { site, path: clean };
}

/** An entry of the list: `prefix` when it ends in "*". */
function ruleOf(entry: string): { site: string; path: string; prefix: boolean } | null {
  const prefix = entry.endsWith('*');
  const text = prefix ? entry.slice(0, -1) : entry;
  if (text.includes('*')) return null;
  const at = prefix && text.endsWith('/') ? parse(`${text}x`) : parse(text);
  if (!at) return null;
  if (prefix && text.endsWith('/')) return { site: at.site, path: at.path.slice(0, -1), prefix };
  return at.path ? { ...at, prefix } : null;
}

export function isReleased(rules: RepoRules | undefined, base: string, url: string): boolean {
  const at = parse(url);
  if (!at?.path || !rules) return false;
  const lists = ['*', base].flatMap(k => (Object.hasOwn(rules, k) ? rules[k] : []));
  return lists.some(entry => {
    const rule = ruleOf(entry);
    return !!rule && rule.site === at.site && (rule.prefix ? at.path.startsWith(rule.path) && at.path.length > rule.path.length : at.path === rule.path);
  });
}

/** What is wrong with the list of the config file; null: nothing. The entry is named by its place: it may carry a credential. */
export function checkRepoRules(raw: unknown, baseIds: string[]): string | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return 'deve ser um objeto: base → lista de endereços';
  for (const [base, list] of Object.entries(raw)) {
    if (base !== '*' && !baseIds.includes(base)) return `a base "${base}" não está em "bases"`;
    if (!Array.isArray(list)) return `"${base}" deve ser uma lista de endereços`;
    const wrong = list.findIndex(e => typeof e !== 'string' || !ruleOf(e));
    if (wrong >= 0) return `o item ${wrong + 1} de "${base}" deve ser um endereço https:// ou ssh de repositório, sem credencial, inteiro ou terminado em "*" depois da barra do host`;
  }
  return null;
}
