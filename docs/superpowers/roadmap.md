# Roadmap do archlens

Objetivo: o `ARCHITECTURE.md` como **base de conhecimento perene** de arquitetura (corporativa, de
soluções e de aplicações), montada e lapidada por prompts e pela leitura de repositórios; e, a partir
dela, **visões C4 e ArchiMate** geradas sob demanda (panoramas ou recortes por aplicação, funcionalidade
de negócio ou produto).

Cada item tem o próprio spec e o próprio plano (`docs/superpowers/specs/`, `docs/superpowers/plans/`).

| # | Item | Status | Spec / plano | Entrega |
|---|---|---|---|---|
| a | Evolução incremental da base: delta → plano → apply, casamento de entidades, conflitos, proveniência, ciclo de vida, histórico | feito | [spec](specs/2026-09-30-kb-evolucao-design.md) · [plano](plans/2026-09-30-kb-evolucao.md) | PR #5 → `develop-v2` |
| a.1 | Rascunho e prévia: status `draft`, notação de esboço, diagramas a partir de deltas não mergeados | feito | [spec](specs/2026-09-30-kb-preview-design.md) · [plano](plans/2026-09-30-kb-preview.md) | PR #6 → `develop-v2` |
| a.2 | Agrupamentos e molduras (C4 e ArchiMate): `grouping` + `group` nos membros, recorte `groups.only`/`crossOnly`, molduras ligadas pela visão (resolve agrupadores do prompt virando sistemas) | feito | [spec](specs/2026-10-02-kb-groups-design.md) · [plano](plans/2026-10-02-kb-groups.md) | PR #8 → `develop-v2` |
| a.3 | Modelo canônico fora do `ARCHITECTURE.md`: pasta `architecture/` (manifesto, `model.json` ou `model/*.json`, visões, histórico, notas) atrás de uma camada de armazenamento; `ARCHITECTURE.md` 100% gerado; `check` e `migrate` | feito | [spec](specs/2026-10-01-kb-store-design.md) · [plano](plans/2026-10-01-kb-store.md) | PR #7 → `develop-v2` |
| b | Leitura de repositórios (`archlens scan`): graphify, docker-compose, Kubernetes/Helm, Terraform, OpenAPI/AsyncAPI e build → inventário com arquivo e linha → delta com proveniência; papel do repositório sempre perguntado; correlação por tópicos e chamadas; o que sumiu vira pergunta | feito | [spec](specs/2026-10-03-repo-reading-design.md) · [plano](plans/2026-10-03-repo-reading.md) | PR #10 → `develop-v2` |
| c | Lacunas de visões: nível deployment do C4, mapa de capacidades, foco de negócio projetado no C4, fluxos de eventos entre sistemas | planejado | [P10](roadmap-produto/P10-visoes-que-faltam.md) | — |
| d | Exportações: Structurizr DSL, PlantUML/Mermaid, ArchiMate Open Exchange | planejado | [P11](roadmap-produto/P11-exportacoes.md) | — |
| e | Fonte plugável do modelo canônico: outras pastas, buckets, um gbrain via MCP (novo adaptador do store; campo `store` reservado no manifesto pelo a.3) | detalhado em e.1–e.4 | — | — |
| e.1 | Formato canônico unificado (2.0): tipos ArchiMate + perfil C4 gravado, hierarquia plana por `parent`, relações só ArchiMate, banco como `application-component`, propriedades com catálogo, `migrate` 1.x → 2.0, C4 derivado através de serviços, aninhamento visual no ArchiMate (`nesting`) | feito | [spec](specs/2026-10-17-canonical-format-design.md) · [plano](plans/2026-10-17-canonical-format.md) | PR #13 → `develop-v2` |
| e.2 | Contrato de conector (store v2): subgrafos, gravação por operações atômicas, versão otimista, histórico no store; conectores `model.json` (padrão) e pasta com um markdown por nó | feito | [spec](specs/2026-10-17-store-connectors-design.md) · [plano](plans/2026-10-17-store-connectors.md) | PR #14 → `develop-v2` |
| e.3 | Três skills sobre uma biblioteca comum, com `plan`/`apply`/`query`: plan (→ plano final resolvido contra o canônico, com prévia), apply (grava o plano final) e query (→ diagramas ou markdown) | feito | [spec](specs/2026-10-18-plan-apply-query-design.md) · [plano](plans/2026-10-18-plan-apply-query.md) | PR #15 → `develop-v2` |
| e.4 | Conectores remotos: gbrain, neo4j, banco relacional, bucket S3 (um ciclo por conector) | detalhado em e.4.1–e.4.4 | — | — |
| e.4.1 | Base compartilhada no gbrain: versão por objeto (conjunto de leitura e de escrita, duplicata criada em paralelo, rodada numerada ao gravar), `archlens init`, conector `gbrain` nos modos git (commit por apply) e MCP (o agente chama as ferramentas; `remote pull`/`check`, `apply --read-check/--receipts/--resume/--undo`), `store convert` para o gbrain | feito | [spec](specs/2026-10-18-gbrain-connector-design.md) · [plano](plans/2026-10-18-gbrain-connector.md) | PR #18 → `develop-v2` |
| e.4.2 | Conector neo4j | planejado | [P12](roadmap-produto/P12-conectores-remotos.md) | — |
| e.4.3 | Conector relacional | PostgreSQL feito na GUI; faltam as visões SQL e o acesso pela CLI (P17) | [P12](roadmap-produto/P12-conectores-remotos.md) | — |
| e.4.4 | Conector S3 | planejado | [P12](roadmap-produto/P12-conectores-remotos.md) | — |
| f | archlens-ask: consulta à base no gbrain para assistentes sem execução de código (M365 Copilot, Claude Desktop), em pacote de texto derivado do archlens completo (`portable/archlens-ask/`), com markdown e Mermaid | feito | [spec](specs/2026-10-25-archlens-ask-design.md) · [plano](plans/2026-10-25-archlens-ask.md) | PR #21 → `develop-v2` |
| g | GUI web (`apps/gui/`, `archlens serve`): explorar a base no navegador (diagrama, explorador, cartão do elemento, trilha, menu de contexto) e busca em texto com LLM (Anthropic ou compatível com OpenAI) | feito | [spec](specs/2026-10-28-archlens-gui-design.md) · planos [fase 1](plans/2026-10-29-archlens-gui-fase-1.md) e [fase 2](plans/2026-10-29-archlens-gui-fase-2.md) | PRs #24 e #26 → `develop-v2` |
| g.1 | Lançadores: `bin/archlens` e `bin/archlens.cmd`, para chamar a CLI sem `npm link` | feito | [plano](plans/2026-11-03-archlens-lancadores.md) | PR #30 → `develop-v2` |
| g.2 | Planejar pela GUI: chat que monta o delta, decisões por botões, prévia, anexar repositório e Aplicar | feito | [spec](specs/2026-11-03-gui-planejar-design.md) · [plano](plans/2026-11-03-gui-planejar.md) | PR #33 → `develop-v2` |
| g.3 | Documentação do nó: texto em markdown por elemento, na base, no HTML gerado e na GUI | feito | [spec](specs/2026-11-04-documentacao-do-no-design.md) · [plano](plans/2026-11-04-documentacao-do-no.md) | PR #34 → `develop-v2` |
| g.4 | Painel do nó e edição pela tela (propriedades e documentação), no Planejar e no Navegar; logo e avisos | feito | specs [painel](specs/2026-11-09-painel-do-no-e-edicao-no-planejar-design.md) e [navegar editável](specs/2026-11-09-navegar-editavel-logo-avisos-design.md) · planos [painel](plans/2026-11-09-painel-do-no-e-edicao-no-planejar.md) e [navegar editável](plans/2026-11-10-navegar-editavel-logo-avisos.md) | PR #36 → `develop-v2` |
| g.5 | GUI: Agrupar na barra, notação estável, espera por visão e etapas do Aplicar | feito | [spec](specs/2026-11-10-gui-notacao-carregamento-aplicar-design.md) · [plano](plans/2026-11-10-gui-notacao-carregamento-aplicar.md) | PR #37 → `develop-v2` |
| h | Roadmap de produto: análise de arquitetura, segurança e manutenção, e os planos P00 a P21 | em andamento | [análise e ordem](roadmap-produto/README.md) | PRs #38 e #39 → `develop-v2`; andamento na seção abaixo |

Débitos técnicos registrados:

- [Latência dos diagramas](specs/2026-10-28-diagram-latency-tech-debt.md) (medição de outubro; as propostas entram no P05).
- [Exigir o Node 24 na v1](specs/2026-12-26-node-24-tech-debt.md) e apagar o cache próprio que mantém o Node 22 rápido (até abril de 2027).

## Roadmap de produto (P00 a P21)

O que vem depois dos itens acima está em [`roadmap-produto/`](roadmap-produto/README.md): a análise, a ordem
sugerida e um brief por plano. Andamento:

| Plano | Entrega | Status | Spec / plano | Entrega |
|---|---|---|---|---|
| [P01](roadmap-produto/P01-ci-e-suite-verde.md) | CI no GitHub Actions, lint, fixtures congeladas | feito | [spec](specs/2026-11-15-ci-e-suite-vigiada-design.md) | PR #40 → `develop-v2` |
| [P07](roadmap-produto/P07-hardening-da-gui.md) | Isolamento do diagrama, CSP, clone sem rede interna, modelo de ameaças | feito | [spec](specs/2026-11-16-hardening-da-gui-design.md) · [plano](plans/2026-11-16-hardening-da-gui.md) | commits `376be8d`…`74850f1` em `develop-v2` |
| [P14](roadmap-produto/P14-distribuicao-release-e-docs.md) | Release automatizado, este roadmap em dia, documentação por público | feito | [spec](specs/2026-11-18-release-e-documentacao-design.md) · [plano](plans/2026-11-18-release-e-documentacao.md) | PR #41 → `develop-v2` |
| [P19](roadmap-produto/P19-identidade-visual-da-gui.md), corte 1 | Identidade visual: moldura da GUI, com mais espaço para o diagrama | feito | [spec](specs/2026-12-10-identidade-visual-da-gui-corte-1-design.md) · [plano](plans/2026-12-10-identidade-visual-da-gui-corte-1.md) | PR #45 → `develop-v2` |
| [P05](roadmap-produto/P05-performance-e-escala.md), ciclo 1 | Base sintética, benchmarks e orçamentos de tempo ([medição 1](../desempenho/medicao-1.md)) | feito | [spec](specs/2026-12-10-medicao-de-performance-design.md) · [plano](plans/2026-12-10-medicao-de-performance.md) | PR #46 → `develop-v2` |
| [P05](roadmap-produto/P05-performance-e-escala.md), ciclo 2 | Visões grandes: mapa resumido, layout, documento e releitura ([medição 2](../desempenho/medicao-2.md)) | feito; [itens em aberto](roadmap-produto/P05-performance-e-escala.md#andamento) | [spec](specs/2026-12-23-performance-ciclo-2-design.md) · [plano](plans/2026-12-23-performance-ciclo-2.md) | PR #48 → `develop-v2` |
| [P20](roadmap-produto/P20-arvore-da-arquitetura-e-tela-inicial.md) | Tela inicial sem o panorama e árvore da arquitetura ([medição 3](../desempenho/medicao-3.md)) | feito | [spec](specs/2026-12-24-arvore-e-tela-inicial-design.md) · [plano](plans/2026-12-24-arvore-e-tela-inicial.md) | PR #50 → `develop-v2` |
| [P10](roadmap-produto/P10-visoes-que-faltam.md), só os defeitos | Defeitos de visão já registrados | feito | [spec](specs/2026-12-25-defeitos-de-visao-design.md) · [plano](plans/2026-12-25-defeitos-de-visao.md) | PR #52 → `develop-v2` |
| Versão 0.7.0 | Lançamento com o que está acima, como ponto de partida da v1 | feito (2026-12-25) | — | [release](https://github.com/expersoft/archlens/releases/tag/v0.7.0) · [changelog](../../CHANGELOG.md) · PRs #53 → `develop-v2` e #54 → `main` |
| [P00](roadmap-produto/P00-linhas-v0-e-v1.md) | Abertura da linha v1 (`next`) | feito | [spec](specs/2026-12-25-linhas-v0-e-v1-design.md) · [plano](plans/2026-12-25-linhas-v0-e-v1.md) | PR #56 → `develop-v2`; `next` criada em 2026-12-25 |
| [P02](roadmap-produto/P02-nucleo-typescript-e-fronteira.md), plano 1 | Node 22.18, fronteira pública do núcleo e renomeação para TypeScript | feito | [spec](specs/2026-12-26-nucleo-typescript-design.md) · [plano 1](plans/2026-12-26-nucleo-typescript-1.md) | PRs #62, #63 e #64 → `next` |
| [P02](roadmap-produto/P02-nucleo-typescript-e-fronteira.md), plano 2 | Tipos no núcleo e na CLI | feito | [plano 2](plans/2026-12-26-nucleo-typescript-2.md) | PRs #65, #67, #68, #70, #73, #74 e #75 → `next` |
| [P02](roadmap-produto/P02-nucleo-typescript-e-fronteira.md), plano 3 | Tipos no servidor da GUI; conclui o P02 | feito | [plano 3](plans/2026-12-27-nucleo-typescript-3.md) | PRs #78, #79, #80 e #82 → `next` |
| [P21](roadmap-produto/P21-documento-e-diagramas-sob-demanda.md) | Documento e diagramas sob demanda; antes do P04 ([medição 4](../desempenho/medicao-4.md)) | feito | [spec](specs/2026-12-27-documento-e-diagramas-sob-demanda-design.md) · [plano](plans/2026-12-27-documento-e-diagramas-sob-demanda.md) | PR #85 → `next` |
| [P04](roadmap-produto/P04-store-assincrono.md) | Contrato de conector assíncrono, sem releituras da base, e um worker por base na GUI ([medição 5](../desempenho/medicao-5.md)) | feito | [spec](specs/2026-12-27-store-assincrono-design.md) · [plano 1](plans/2026-12-27-store-assincrono-ciclo-1.md) · [plano 2](plans/2026-12-27-store-assincrono-ciclo-2.md) · [plano 3](plans/2026-12-27-store-assincrono-ciclo-3.md) | PRs #86 (0.x), #87, #88, #89 e #92 → `next` |
| [P03](roadmap-produto/P03-decompor-render-e-cli.md) | `render`, CLI e `layout` em partes; cliente do diagrama em módulos testáveis | feito | [spec](specs/2026-12-28-decompor-render-e-cli-design.md), [plano](plans/2026-12-28-decompor-render-e-cli.md) | PRs #95, #96, #97 e a divisão da CLI → `next` |
| [P19](roadmap-produto/P19-identidade-visual-da-gui.md), corte 2 | Identidade visual dentro do diagrama: lente, anéis e a fonte da GUI | feito | [spec](specs/2026-12-28-identidade-visual-corte-2-design.md) · [plano](plans/2026-12-28-identidade-visual-corte-2.md) | PR para a `next` |
| [P06](roadmap-produto/P06-autenticacao-e-autorizacao.md) | Login da empresa e permissões por base; autoria; limite do LLM por pessoa | feito (2026-12-29), PRs #100, #101 e #102 → `next` | [spec](specs/2026-12-28-login-e-permissoes-design.md) | [plano 1](plans/2026-12-28-login-e-permissoes-1.md), [plano 2](plans/2026-12-29-login-e-permissoes-2.md), [plano 3](plans/2026-12-29-login-e-permissoes-3.md) |
| P22 | Tela única: um chat e um diagrama para consultar e mudar; vem antes do P15-1 | feito: PRs #104, #105 e #106, com a [avaliação com um modelo real](../desempenho/avaliacao-agente-ampliado.md) aprovada | [spec](specs/2026-12-29-tela-unica-design.md), [plano 1](plans/2026-12-29-tela-unica-1.md), [plano 2](plans/2026-12-29-tela-unica-2.md), [plano 3](plans/2026-12-29-tela-unica-3.md) | — |
| P15-1 | Criar, renomear, mudar o ciclo de vida e excluir elementos pela tela, sem gastar tokens | feito (2026-12-30), PRs #107 (servidor e edição no diagrama) e #108 (árvore) → `next` | [spec](specs/2026-12-30-edicao-no-diagrama-design.md), [plano 1](plans/2026-12-30-edicao-no-diagrama-1.md), [plano 2](plans/2026-12-30-edicao-no-diagrama-2.md), [plano 3](plans/2026-12-30-edicao-no-diagrama-3.md) | — |
| P15-2, P08-A, P12 (PostgreSQL), P16, P09-1, P09-2, P17-1 a P17-3, P11-1 | Até a 1.0.0, nesta ordem; quatro trilhas podem andar em paralelo | P15-2 concluído ([desenho](specs/2026-12-30-ligacoes-pela-tela-design.md), PRs #111 e #114); P12 (PostgreSQL) com as entregas 1 e 2 feitas ([conferir só no uso](plans/2027-01-02-conferir-no-uso.md), [conector e migração](plans/2027-01-02-postgresql-conector-e-migracao.md)), faltando as visões SQL; P08-A com [desenho](specs/2027-01-01-empacotamento-e-operacao-design.md) e as três entregas feitas ([1](plans/2027-01-01-empacotamento-e-operacao-1.md), [2](plans/2027-01-01-empacotamento-e-operacao-2.md), [3](plans/2027-01-01-empacotamento-e-operacao-3.md); PRs #116 e #118, e a terceira em seguida), faltando só a conferência em contas reais; os demais, não iniciados | [ordem e dependências](roadmap-produto/README.md#4-roadmap) | — |
| P10 (visões novas) | Opcional antes da 1.0.0 | não iniciado | [P10](roadmap-produto/P10-visoes-que-faltam.md) | — |
| P08-B, P09-3, P11 (outros formatos), P12 (S3 e neo4j), P13, P15-3, P17-4, P18 | Depois da 1.0.0 | não iniciados | [ordem e dependências](roadmap-produto/README.md#4-roadmap) | — |

## Pendências registradas

- `planned` e `inferred` usam tracejados parecidos e se confundem na tela. → resolvido pelos defeitos do P10: o inferido ganhou a marca `⚠︎`.
- `build` sempre regrava o `ARCHITECTURE.md` (a data `generated:` gera ruído no git). → resolvido pelo a.3 (documento determinístico).
- `ARCHITECTURE.md` escrito à mão (sem bloco `archlens-json`): a mensagem de erro não orienta o que fazer; resolvido pelo a.3 (`E_STORE_NOT_BASE` orienta a tratar como texto livre).
- Base única em um arquivo: dividir por domínio quando a base crescer. → o a.3 aceita `layout.model: "model/"`.
- Do PR #6: botões de exportar do artefato.
- Do PR #6, resolvidas pelos defeitos do P10: `?` pendente na relação errada quando um delta remove várias paralelas (a remoção em si também errava); pendências de visão sem marca visual; esboço que escondia o tracejado de `planned`; trocar uma relação por duas paralelas exigia duas rodadas. Os consumidores de tópicos ligados por `flow` já aparecem em `impact`; o fluxo de eventos entre sistemas é visão nova do P10.
- `groups.crossOnly` (e `groups.only` com `depth`) em ArchiMate com `granularity` `container` ou `system` não considera as relações que sobem dos containers escondidos: a visão pode sair vazia. Achado da revisão dos defeitos do P10; limite descrito em `references/views.md`.
