// The phrases that link two elements: the person picks "usa", and the type and the direction come from here. What is accepted is what the core accepts.
import { checkRelationship, ELEMENT_TYPES, explainEdge, RELATIONSHIP_TYPES } from '../../../../scripts/lib/index.ts';
import type { ElementType, RelationshipType } from '../../../../scripts/lib/index.ts';

export type AccessType = 'read' | 'write' | 'readwrite';
export const ACCESS_TYPES: readonly AccessType[] = ['read', 'write', 'readwrite'];
/** `from` and `to`: as it will be written, which may be the other way round. `rare`: accepted, with a remark. */
export interface LinkChoice { type: RelationshipType; accessType?: AccessType; from: string; to: string; phrase: string; sentence: string; impact: string; rare?: true }
export interface LinkEnd { id: string; name: string; type: ElementType }

export const PHRASES_MAX = 5;
/** `back`: written from the other one. */
interface Phrase { text: string; type: RelationshipType; back?: true; access?: AccessType }

const p = (text: string, type: RelationshipType, back?: true): Phrase => ({ text, type, ...(back ? { back } : {}) });
const access = (text: string, mode: AccessType, back?: true): Phrase => ({ ...p(text, 'access', back), access: mode });
const USES = p('usa', 'serving', true), SERVES = p('é usado por', 'serving'), SENDS = p('envia dados para', 'flow'), RELATED = p('tem relação com', 'association');

type Spec = { layer: string; aspect: string };
const isPassive = (x: Spec) => x.aspect === 'passive', isDoer = (x: Spec) => x.aspect === 'active' || x.aspect === 'behavior';
const isGround = (x: Spec) => (x.layer === 'technology' || x.layer === 'physical') && x.aspect === 'active';
const isApp = (x: Spec) => x.layer === 'application', isWhy = (x: Spec) => x.layer === 'motivation';

/** The first that serves is the one of the pair. */
const PAIRS: { when(a: Spec, b: Spec): boolean; phrases: Phrase[] }[] = [
  { when: (a, b) => isDoer(a) && isPassive(b), phrases: [access('lê', 'read'), access('grava', 'write'), access('lê e grava', 'readwrite')] },
  { when: (a, b) => isPassive(a) && isDoer(b), phrases: [access('é lido por', 'read', true), access('é gravado por', 'write', true)] },
  { when: (a, b) => isPassive(a) && isPassive(b), phrases: [p('realiza', 'realization'), p('faz parte de', 'aggregation', true), RELATED] },
  { when: (_, b) => isWhy(b), phrases: [p('atende a', 'realization'), p('influencia', 'influence')] },
  { when: a => isWhy(a), phrases: [p('é atendido por', 'realization', true), p('influencia', 'influence')] },
  { when: (a, b) => isGround(a) && isApp(b), phrases: [p('hospeda', 'assignment'), SERVES] },
  { when: (a, b) => isApp(a) && isGround(b), phrases: [p('roda em', 'assignment', true), USES] },
  { when: (a, b) => a.aspect === 'active' && b.aspect === 'behavior' && a.layer === b.layer, phrases: [p('executa', 'assignment'), USES, SERVES] },
  { when: (a, b) => a.aspect === 'behavior' && b.aspect === 'active' && a.layer === b.layer, phrases: [p('é executado por', 'assignment', true), USES, SERVES] },
  { when: (a, b) => isApp(a) && b.layer === 'business', phrases: [SERVES, p('realiza', 'realization'), SENDS] },
  { when: () => true, phrases: [USES, SERVES, SENDS, p('dispara', 'triggering')] },
];

/** What each type says from one end and from the other, where the pair has no phrase of its own. */
const TYPES: Record<RelationshipType, [ahead: string, back: string]> = {
  composition: ['é composto de', 'é parte inseparável de'], aggregation: ['agrupa', 'faz parte de'], assignment: ['executa ou hospeda', 'é executado ou hospedado por'],
  realization: ['realiza', 'é realizado por'], serving: ['é usado por', 'usa'], access: ['acessa', 'é acessado por'], influence: ['influencia', 'é influenciado por'],
  triggering: ['dispara', 'é disparado por'], flow: ['envia dados para', 'recebe dados de'], specialization: ['é um tipo de', 'tem como tipo'], association: ['tem relação com', 'tem relação com'],
};
const ACCESS: Record<AccessType, [ahead: string, back: string]> = { read: ['lê', 'é lido por'], write: ['grava', 'é gravado por'], readwrite: ['lê e grava', 'é lido e gravado por'] };

/** Null: refused by the core. */
function choice(from: LinkEnd, to: LinkEnd, { text, type, back, access: accessType }: Phrase): LinkChoice | null {
  const [a, b] = back ? [to, from] : [from, to];
  const problem = checkRelationship(type, a.type, b.type);
  if (problem?.level === 'error') return null;
  const { sentence, impact } = explainEdge({ from: a.id, to: b.id, type, accessType }, { [a.id]: a, [b.id]: b }, 'archimate');
  return { phrase: text, type, ...(accessType ? { accessType } : {}), from: a.id, to: b.id, sentence, impact, ...(problem ? { rare: true as const } : {}) };
}

/** The phrases of the pair, the clean ones only, the first being the likeliest. */
export function phrasesFor(from: LinkEnd, to: LinkEnd): LinkChoice[] {
  const a = ELEMENT_TYPES[from.type], b = ELEMENT_TYPES[to.type];
  const clean = (list: Phrase[]) => list.map(x => choice(from, to, x)).filter((c): c is LinkChoice => !!c && !c.rare);
  const found = clean(PAIRS.find(x => x.when(a, b))!.phrases).slice(0, PHRASES_MAX);
  return found.length ? found : clean([RELATED]); // an association is always accepted
}

/** Every type the core accepts between the two, both ways; an access, once for each way of accessing. */
export function allChoices(from: LinkEnd, to: LinkEnd): LinkChoice[] {
  return (Object.keys(RELATIONSHIP_TYPES) as RelationshipType[])
    .flatMap((type): Phrase[] => (type === 'access'
      ? ACCESS_TYPES.flatMap(m => [access(ACCESS[m][0], m), access(ACCESS[m][1], m, true)])
      : [p(TYPES[type][0], type), p(TYPES[type][1], type, true)]))
    .map(x => choice(from, to, x)).filter((c): c is LinkChoice => c !== null);
}
