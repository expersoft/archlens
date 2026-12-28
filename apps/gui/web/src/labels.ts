/** Camadas na ordem da árvore, com o rótulo em pt-BR. */
export const LAYERS: [string, string][] = [
  ['business', 'Negócio'], ['application', 'Aplicação'], ['technology', 'Tecnologia'], ['strategy', 'Estratégia'],
  ['motivation', 'Motivação'], ['implementation', 'Implementação'], ['physical', 'Física'], ['other', 'Outros'],
];

const LAYER_LABEL: Record<string, string> = Object.fromEntries(LAYERS);

export const layerLabel = (layer: string) => LAYER_LABEL[layer] ?? layer;

/** Dica de tipo de um elemento: o rótulo C4 quando houver, senão o tipo ArchiMate. */
export const typeHint = (e: { c4Label?: string | null; typeLabel?: string; type?: string }) =>
  e.c4Label ?? e.typeLabel ?? e.type ?? '';

/** Variável de cor do diagrama para cada camada (as mesmas de scripts/lib/render/styles.ts). */
export const LAYER_VAR: Record<string, string> = {
  business: 'biz', application: 'app', technology: 'tech', physical: 'tech', motivation: 'mot',
  strategy: 'str', implementation: 'impl', other: 'oth',
};

/** Tipos ArchiMate em pt-BR, pelo rótulo em inglês que a base manda (o `label` de ELEMENT_TYPES em registry.ts). */
export const ARCHIMATE_PT: Record<string, string> = {
  'Resource': 'Recurso', 'Capability': 'Capacidade', 'Value Stream': 'Fluxo de valor', 'Course of Action': 'Curso de ação',
  'Business Actor': 'Ator de negócio', 'Business Role': 'Papel de negócio', 'Business Collaboration': 'Colaboração de negócio',
  'Business Interface': 'Interface de negócio', 'Business Process': 'Processo de negócio', 'Business Function': 'Função de negócio',
  'Business Interaction': 'Interação de negócio', 'Business Event': 'Evento de negócio', 'Business Service': 'Serviço de negócio',
  'Business Object': 'Objeto de negócio', 'Contract': 'Contrato', 'Representation': 'Representação', 'Product': 'Produto',
  'Application Component': 'Componente de aplicação', 'Application Collaboration': 'Colaboração de aplicação',
  'Application Interface': 'Interface de aplicação', 'Application Function': 'Função de aplicação',
  'Application Interaction': 'Interação de aplicação', 'Application Process': 'Processo de aplicação',
  'Application Event': 'Evento de aplicação', 'Application Service': 'Serviço de aplicação', 'Data Object': 'Objeto de dados',
  'Node': 'Nó', 'Device': 'Dispositivo', 'System Software': 'Software de sistema', 'Technology Collaboration': 'Colaboração de tecnologia',
  'Technology Interface': 'Interface de tecnologia', 'Path': 'Caminho', 'Communication Network': 'Rede de comunicação',
  'Technology Function': 'Função de tecnologia', 'Technology Process': 'Processo de tecnologia',
  'Technology Interaction': 'Interação de tecnologia', 'Technology Event': 'Evento de tecnologia',
  'Technology Service': 'Serviço de tecnologia', 'Artifact': 'Artefato', 'Equipment': 'Equipamento', 'Facility': 'Instalação',
  'Distribution Network': 'Rede de distribuição', 'Material': 'Material',
  'Stakeholder': 'Parte interessada', 'Driver': 'Direcionador', 'Assessment': 'Avaliação', 'Goal': 'Objetivo', 'Outcome': 'Resultado',
  'Principle': 'Princípio', 'Requirement': 'Requisito', 'Constraint': 'Restrição', 'Meaning': 'Significado', 'Value': 'Valor',
  'Work Package': 'Pacote de trabalho', 'Deliverable': 'Entregável', 'Implementation Event': 'Evento de implementação',
  'Plateau': 'Platô', 'Gap': 'Lacuna', 'Grouping': 'Agrupamento', 'Location': 'Localização',
};

/** Tipos C4 em pt-BR (minúsculos: vêm depois do tipo ArchiMate), pelo rótulo de C4_LABELS em registry.ts. */
export const C4_PT: Record<string, string> = {
  'Person': 'pessoa', 'Software System': 'sistema de software', 'Container': 'contêiner', 'Component': 'componente',
  'Deployment Node': 'nó de implantação', 'Infrastructure Node': 'nó de infraestrutura',
};

/** Números como na página inicial: "1.234". */
const numbers = new Intl.NumberFormat('pt-BR');
export const numberText = (n: number) => numbers.format(n);

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Linha de tipo do cartão: "Componente de aplicação, sistema de software no C4" (rótulo sem tradução fica como veio). */
export const typeLine = (e: { typeLabel?: string | null; c4Label?: string | null }) => {
  const am = e.typeLabel ? ARCHIMATE_PT[e.typeLabel] ?? e.typeLabel : '';
  const c4 = e.c4Label ? `${C4_PT[e.c4Label] ?? e.c4Label} no C4` : '';
  if (!am) return capital(c4);
  return c4 ? `${am}, ${c4}` : am;
};
