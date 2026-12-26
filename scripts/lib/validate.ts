// Model validation: errors block rendering, warnings are advisory. Codes are stable.
import { normalizeModel } from './model.ts';
import { supportDirection, STATUSES } from './registry.ts';
import { whereSpec } from './query-where.ts';
import type { CodedError } from './coded-error.ts';
import type { Model, ModelElement, ModelIssue } from './model.ts';
import type { RawModel } from './formats.ts';
import type { UncheckedModel } from './unchecked.ts';

export type Finding = Omit<ModelIssue, 'level'>;
type PropertyType = NonNullable<NonNullable<RawModel['properties']>[string]['type']>;

export function validateModel(raw: UncheckedModel | null | undefined): { errors: Finding[]; warnings: Finding[]; model: Model } {
  const model = normalizeModel(raw);
  const strip = ({ level, ...rest }: ModelIssue): Finding => rest;
  const errors = model.issues.filter(i => i.level === 'error').map(strip);
  const warnings = model.issues.filter(i => i.level === 'warning').map(strip);

  // Advisory checks that need the whole model.
  const connected = new Set<string>();
  for (const r of model.relationships) { connected.add(r.from); connected.add(r.to); }
  for (const e of model.elements.values()) {
    if (e.parent) { connected.add(e.id); connected.add(e.parent); }
  }
  for (const e of model.elements.values()) {
    if (e.type === 'grouping') continue;
    if (!connected.has(e.id)) warnings.push({ code: 'W_ORPHAN', message: `"${e.id}" não tem relacionamentos`, path: e.path, hint: 'conecte-o ou remova-o; elementos isolados não aparecem em visões com âncora' });
  }
  const withMembers = new Set([...model.elements.values()].map(e => e.groupId).filter(Boolean));
  for (const g of model.elements.values()) {
    if (g.type === 'grouping' && !withMembers.has(g.id)) {
      warnings.push({ code: 'W_GROUP_EMPTY', message: `agrupamento "${g.id}" não tem membros`, path: g.path,
        hint: 'preencha "group" nos elementos que pertencem a ele, ou remova o agrupamento' });
    }
  }
  for (const r of model.relationships) {
    if (r.status === 'retired') continue;
    const dir = supportDirection(r);
    if (!dir) continue;
    const [sup, dep] = dir.map(id => model.elements.get(id));
    if (sup?.status === 'retired' && dep && dep.status !== 'retired') {
      warnings.push({ code: 'W_RETIRED_DEPENDENCY', message: `"${dep.id}" (${dep.status}) depende de "${sup.id}", que está retired`, path: r.path,
        hint: 'aponte a dependência para o substituto ou mude o status do dependente' });
    }
  }
  const inferred = [...model.elements.values()].filter(e => e.inferred);
  if (inferred.length) {
    warnings.push({ code: 'W_INFERRED', message: `${inferred.length} elemento(s) inferidos (texto livre ou leitura de repositório)`, path: 'model.elements', hint: 'revise a seção "Premissas e inferências" do ARCHITECTURE.md' });
  }
  warnings.push(...propertyWarnings(raw, model));
  const seenViews = new Set<string>();
  model.views.forEach(v => {
    const i = raw!.views!.indexOf(v); // the model leaves out what is not a view
    const ids = (list: string[] | null | undefined, field: string): string[] => {
      if (!list || Array.isArray(list)) return list || [];
      errors.push({ code: 'E_SCHEMA', message: `"${field}" da visão "${v.key}" não é uma lista`, path: `views[${i}].${field}`, hint: `use uma lista de ids, ex.: "${field.split('.').pop()}": ["loja.api"]` });
      return [];
    };
    if (!v.key) errors.push({ code: 'E_VIEW_KEY', message: 'visão sem "key"', path: `views[${i}]`, hint: 'dê um identificador único à visão' });
    else if (seenViews.has(v.key)) errors.push({ code: 'E_VIEW_KEY', message: `visão duplicada "${v.key}"`, path: `views[${i}]`, hint: 'keys de visões são únicas' });
    seenViews.add(v.key);
    if (v.status !== undefined && (!Array.isArray(v.status) || v.status.some(s => !STATUSES.includes(s)))) {
      errors.push({ code: 'E_VIEW_STATUS', message: `visão "${v.key}" tem "status" inválido: ${JSON.stringify(v.status)}`, path: `views[${i}].status`,
        hint: `use uma lista com ${STATUSES.join(' | ')}, ex.: ["planned","active"]` });
    }
    try { whereSpec(v); } catch (e) {
      errors.push({ code: (e as CodedError).code!, message: `visão "${v.key}" tem "where" inválido: ${JSON.stringify(v.where)}`, path: `views[${i}].where`, hint: (e as CodedError).hint! });
    }
    const shown = Array.isArray(v.status) ? v.status : STATUSES.filter(s => s !== 'retired');
    for (const gid of Array.isArray(v.groups?.only) ? v.groups.only : []) {
      const g = model.elements.get(gid);
      const at = { code: 'E_VIEW_GROUP', path: `views[${i}].groups.only` };
      if (!g) errors.push({ ...at, message: `visão "${v.key}" lista "${gid}" em groups.only, que não existe`, hint: 'use o id de um elemento do tipo "grouping"' });
      else if (g.type !== 'grouping') errors.push({ ...at, message: `visão "${v.key}" lista "${gid}" em groups.only, que não é um agrupamento`, hint: 'use ids de elementos do tipo "grouping"' });
      else if (!shown.includes(g.status)) {
        errors.push({ ...at, message: `visão "${v.key}" lista "${gid}" em groups.only, que está oculto pelo filtro de status (${g.status})`,
          hint: `remova "${gid}" de groups.only ou acrescente "${g.status}" em "status" da visão` });
      }
    }
    for (const f of ['scope', 'anchor', ...ids(v.focus, 'focus'), ...ids(v.expand, 'expand'), ...ids((v.nesting as { except?: string[] } | undefined)?.except, 'nesting.except')].map(k => (k === 'scope' || k === 'anchor') ? v[k] : k)) {
      if (f && !model.elements.has(f)) errors.push({ code: 'E_UNKNOWN_REF', message: `visão "${v.key}" referencia "${f}", que não existe`, path: `views[${i}]`, hint: 'use o id de um elemento do modelo' });
    }
  });
  return { errors, warnings, model };
}

const PROPERTY_TYPES: Record<PropertyType, (v: unknown) => boolean> = {
  string: v => typeof v === 'string', number: v => typeof v === 'number', boolean: v => typeof v === 'boolean',
  'string[]': v => Array.isArray(v) && v.every(x => typeof x === 'string'),
};

/** With a property catalog ("properties" in archlens.json): unknown keys, wrong types, values off the list, wrong element type. */
function propertyWarnings(raw: UncheckedModel | null | undefined, model: Model): Finding[] {
  const catalog = raw?.properties;
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) return [];
  const out: Finding[] = [];
  const check = (owner: string, kind: string, props: ModelElement['properties'], path: string) => {
    for (const [k, v] of Object.entries(props || {})) {
      const warn = (message: string, hint: string) => out.push({ code: 'W_PROPERTY', message, path: `${path}.properties.${k}`, hint });
      const def = Object.hasOwn(catalog, k) ? catalog[k] : null;
      if (!def) {
        warn(`propriedade "${k}" de "${owner}" não está no catálogo`, `declare "${k}" em "properties" do archlens.json, ou use uma das chaves: ${Object.keys(catalog).join(', ')}`);
        continue;
      }
      const type = def.type ?? 'string';
      if (Object.hasOwn(PROPERTY_TYPES, type) && !PROPERTY_TYPES[type](v)) warn(`propriedade "${k}" de "${owner}" deveria ser ${type}`, `ajuste o valor ${JSON.stringify(v)}`);
      else if (Array.isArray(def.values)) {
        const off = (Array.isArray(v) ? v : [v]).filter(x => !def.values!.includes(x));
        if (off.length) warn(`valor ${off.map(x => JSON.stringify(x)).join(', ')} de "${k}" em "${owner}" fora da lista`, `use ${def.values.join(' | ')}`);
      }
      if (Array.isArray(def.appliesTo) && !def.appliesTo.includes(kind)) warn(`propriedade "${k}" não se aplica a ${kind} ("${owner}")`, `"${k}" vale para ${def.appliesTo.join(', ')}`);
    }
  };
  for (const e of model.elements.values()) check(e.id, e.type, e.properties, e.path);
  for (const r of model.relationships) check(r.id, 'relationship', r.properties, r.path);
  return out;
}
