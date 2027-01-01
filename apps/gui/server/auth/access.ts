// What each person may do in each base: the "access" block of the config file. The routes ask for capabilities, never
// for roles, so that a role can be split without touching them.
import { authorName } from '../../../../scripts/lib/index.ts';
import type { Author } from '../../../../scripts/lib/index.ts';

export type Capability = 'ver' | 'perguntar' | 'planejar' | 'aplicar';
export type Role = 'leitor' | 'analista' | 'editor';
export const CAPABILITIES: Record<Role, readonly Capability[]> = {
  leitor: ['ver'],
  analista: ['ver', 'perguntar'],
  editor: ['ver', 'perguntar', 'planejar', 'aplicar'],
};
export const ALL_CAPABILITIES = CAPABILITIES.editor;

/** base, or "*" for all → group, or "*" for who logged in → role. */
export type Access = Record<string, Record<string, Role>>;
/** Who asks. `groups`: only the ones the access block names; `incomplete`: the issuer did not send them all (then none is kept). */
export interface User { org: 'default'; id: string; name: string; email?: string; groups: string[]; incomplete?: true }
/** An address in the middle of a name, with the marks around it. */
const ADDRESS = /[<(["']*([^\s<>()[\]"',;]*)@[^\s<>()[\]"',;]+[>)\]"']*/g;
/** The base never keeps an email, and an issuer may send one in the name: it goes, or what comes before its "@" stands for it when the name starts by it. */
const withoutEmail = (name: string) => name.replace(ADDRESS, (_, local: string, at: number) => (at ? ' ' : local));
/** The author of what `user` writes. */
export function authorOf({ name, id, email }: User): Author | undefined {
  const said = [name, id].map(text => authorName(withoutEmail(authorName(text) ?? ''))).find(Boolean);
  return said ? { name: said, ...(email ? { email } : {}) } : undefined;
}
export interface Authorizer { can(user: User, target: { org: string; base: string; capability: Capability }): boolean }

const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);

export function createAuthorizer(access: Access): Authorizer {
  return {
    can(user, { org, base, capability }) {
      if (org !== user.org) return false;
      // "*" is a key of the file, never the name of a base or of a group somebody has
      const rules = [own(access, '*'), base === '*' ? undefined : own(access, base)];
      const groups = ['*', ...user.groups.filter(g => g !== '*')];
      return rules.some(r => groups.some(g => { const role = own(r, g); return !!role && CAPABILITIES[role].includes(capability); }));
    },
  };
}

/** What `user` may do in `base`; empty: the base does not exist for them. */
export const capabilitiesOf = (a: Authorizer, user: User, base: string): Capability[] =>
  ALL_CAPABILITIES.filter(capability => a.can(user, { org: user.org, base, capability }));

/** Whether any base of `ids` opens for `user`. */
export const opensAny = (a: Authorizer, user: User, ids: string[]): boolean => ids.some(base => a.can(user, { org: user.org, base, capability: 'ver' }));

/** The groups that change something: the only ones worth keeping of a person. */
export const namedGroups = (access: Access): Set<string> => new Set(Object.values(access).flatMap(Object.keys).filter(g => g !== '*'));
