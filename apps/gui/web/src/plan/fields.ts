import { lifeLabel } from '../edit/life';

const PROP = 'properties.';
/** A field of an element as the person knows it. */
const FIELDS: Record<string, string> = {
  doc: 'documentação', name: 'nome', description: 'descrição', status: 'ciclo de vida', remove: 'exclusão', 'remove-chat': 'exclusão', create: 'criação',
  type: 'tipo', technology: 'tecnologia', group: 'unidade', parent: 'dentro de', aliases: 'apelidos', tags: 'etiquetas', c4: 'papel no C4', external: 'externo',
};
export const fieldLabel = (field: string) => (Object.hasOwn(FIELDS, field) ? FIELDS[field] : field.startsWith(PROP) ? `propriedade ${field.slice(PROP.length)}` : field);
/** On its own: the property by its name, the others with a capital. */
export const fieldTitle = (field: string) => {
  if (field.startsWith(PROP)) return field.slice(PROP.length);
  const s = fieldLabel(field);
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** What it holds, in the words of the screen. */
export const fieldValue = (field: string, value: string) => (field === 'status' ? lifeLabel(value) : value);
