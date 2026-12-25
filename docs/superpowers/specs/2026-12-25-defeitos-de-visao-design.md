# Defeitos de visão do P10: granularidade, remoção de relações, marcas e pendências

- **Data:** 2026-12-25
- **Plano do roadmap:** [P10](../roadmap-produto/P10-visoes-que-faltam.md), só a parte de defeitos · **Linha:** v0
- **Tamanho:** pequeno a médio, um PR
- **Situação:** aprovado pelo dono em 2026-12-25

## Por quê

A v1 vai reorganizar o núcleo (P02, P03, P04). O que estiver errado nas visões e na gravação até lá teria de ser
corrigido duas vezes. Os defeitos registrados foram reproduzidos em `0ddb9bb`, e dois são maiores que o registro:

| Registrado | O que acontece |
|---|---|
| `?` na relação errada quando um delta remove várias paralelas | O `?` é sintoma. Em relações sem `id` gravado, o apply **remove a relação errada**: pedir para remover a 1ª e a 2ª de três apaga a 1ª e a 3ª |
| Com `granularity: "system"`, a realização feita por um container não sobe para o sistema | Com âncora, o sistema perde ligações. Sem âncora, perde **todas**: `examples/repos` mostra 10 elementos e nenhuma ligação |
| `planned` e `inferred` com tracejados parecidos; o esboço esconde os dois | Confirmado. Num nó com ambos, só `planned` aparece |
| Pendência de visão sem marca visual | Confirmado: a prévia guarda a pergunta em `view:<key>`, mas nada a desenha |
| Trocar uma relação por duas paralelas exige duas rodadas | Confirmado: as novas casam com a antiga, que o mesmo delta remove |

## Metas

1. O apply remove exatamente as relações pedidas.
2. Nenhum elemento visível perde ligação só porque a granularidade escondeu suas partes.
3. Planejado e inferido se distinguem sem consultar a legenda, inclusive juntos e em esboço.
4. Quem olha a prévia de uma visão sabe que há decisão pendente sobre ela.
5. Uma relação pode ser trocada por duas num delta só.

**Fora:** consumidores de tópicos (com `flow` já aparecem em `impact`; o resto vai para a visão de fluxos de eventos, na
v1), botões de exportar do artefato, marcas de `planned`/`inferred` nas relações, tipos ou campos novos no formato 2.0.

**O que seria fracasso:** diagramas com o mesmo caminho desenhado duas vezes, elementos que entram na visão sem
sustentar a âncora, ou bases existentes regravadas sem que ninguém tenha pedido.

## Abordagens

A comparação visual está em [Alternativas do P10](https://claude.ai/artifact/LrHC3BUvJU3Jxb5BbLjiBc) (página privada do
dono). O dono escolheu as recomendadas em 2026-12-25.

**Granularidade** (âncora `bp-agendar` em `examples/telemedicina`, por sistemas; hoje são 8 ligações):

| Caminho | Ligações | Troca |
|---|---|---|
| **1. Elevar as relações e só depois derivar (escolhido)** | 9 | Cada caminho aparece uma vez e passa pelo sistema |
| 2. Elevar e manter os atalhos | 13 | Menor mudança no código, mas repete caminhos |
| 3. Reduzir o modelo antes da travessia | 15 | Muda distâncias e a matriz, e traz sistemas que não sustentam a âncora |

O dono decidiu também que a elevação vale para **toda visão ArchiMate**, com ou sem âncora, sabendo que os diagramas
ficam mais densos (o panorama por sistemas da loja vai de 40 para 60 ligações).

**Planejado e inferido:** marca `⚠︎` para inferido (escolhida) ou dois tracejados distintos, que exigem a legenda.

**Pendência de visão:** etiqueta no canto do diagrama (escolhida) ou `?` junto ao título, que a GUI não mostra.

**Remoção errada:** fixar os ids antes das operações (escolhida) ou gravar `id` em todas as relações, o que reescreveria
as bases existentes.

## Comportamento

### 1. Remoção de relações (`scripts/lib/merge.mjs`)

- Os ids das relações são fixados **uma vez**, depois do merge das relações do delta e antes da primeira operação. Todas
  as operações da rodada, a cascata, o conjunto de leitura e o histórico usam esses ids.
- Uma operação sobre uma relação já removida na mesma rodada continua dando `E_UNKNOWN_REF`.
- A ordem das remoções não muda o resultado. A base não ganha `id` onde não tinha.
- O `?` passa a cair na relação certa como consequência.

### 2. Trocar uma relação por duas (`merge.mjs`, `preview.mjs`)

- Uma relação da base que o delta manda remover não é candidata a casar com as relações do delta, como
  `ctx.removing` já faz com os elementos. As novas entram como novas, sem pergunta de conflito.
- Se a pessoa recusar a remoção, a antiga fica ao lado das novas.
- A prévia mostra uma removida e duas novas, e não uma alterada e uma nova: o pareamento de `diffRelationships`
  não usa relações que o plano remove.

### 3. Granularidade (`scripts/lib/query-archimate.mjs`)

Vale para `granularity` `container` e `system`:

1. **Elevar.** Cada ponta escondida **pela granularidade** é trocada pelo ancestral visível mais próximo. Uma ponta
   escondida por outro motivo (camada, `types`, `collapse`, `exclude`, `where`, grupos) não sobe.
2. **Com âncora**, só sobem relações cujas duas pontas a travessia alcançou, para os irmãos não vazarem. Os nós, os
   papéis, as distâncias e a matriz não mudam.
3. A relação elevada é **derivada** (tracejada), mantém o tipo e traz em `via` os elementos escondidos. Relações dentro do
   mesmo ancestral somem.
4. **Uma linha por par de elementos.** Se já existe relação real entre os dois, nenhuma elevada entra. Entre várias
   elevadas, fica a de tipo mais forte; no empate, a primeira do modelo.
5. **Depois, derivar** como hoje, mas a cadeia para no primeiro elemento visível **ou** cujo ancestral visível a elevação
   encontrou. É o que elimina os atalhos.
6. `derive: false` desliga as elevadas também, porque são derivadas.

Com `granularity: "component"` nada muda. As visões C4 têm elevação própria e não mudam.

### 4. Planejado e inferido (`scripts/lib/render.mjs`)

- O tracejado do nó passa a significar só ciclo de vida: `planned` (traço longo) e `deprecated` (como hoje).
- `inferred` vira uma marca `⚠︎` num círculo claro, no canto inferior direito, em C4 e ArchiMate, sem cobrir a
  distância (`↓n`) nem as marcas da prévia (`+ ~ − ?`). Na caixa que guarda filhos, a marca vai no topo, junto às da prévia.
- Num nó `planned` em esboço, o contorno à mão fica tracejado. A marca `⚠︎` também aparece no esboço.
- A legenda explica `planned` e `⚠︎` quando a visão os tem.

### 5. Pendência de visão (`preview.mjs`, `render.mjs`)

- `annotateView` põe na visão as perguntas de `view:<key>`.
- O diagrama mostra no canto superior esquerdo a etiqueta "? N decisão(ões) pendente(s) nesta visão", com o texto das
  perguntas ao passar o mouse e pelo teclado. Aparece no HTML e na GUI.
- Não há manipulador em atributo nem recurso externo, e o texto é escapado (a CSP e o isolamento do iframe não mudam).

## Impacto

- **archlens-ask: sim.** A derivação muda no `RULES.md` §4 (hoje diz "só com âncora"), e o exemplo de `bp-checkout` em
  `EXAMPLES.md` muda (o DB Pedidos passa a servir a API de Pedidos, e não o Serviço de Checkout). Rodar `npm run ask`,
  revisar `eval/perguntas.json` e manter o `INSTRUCTIONS.md` abaixo de 8000 caracteres.
- **GUI: sim.** `viewData` ganha a pendência da visão; conferir a prévia do Planejar, o cartão da relação derivada e os
  avisos de visão grande, já que há mais linhas. Rodar `gui:test`, o e2e (o cliente do diagrama muda) e
  `npm --prefix apps/gui run prompt`, porque `references/views.md` muda.
- **Documentação:** `references/views.md` (derivação e granularidade), `references/c4.md` (borda do inferido),
  `references/merge.md` (troca de relação), `docs/GUIA.md`, `CHANGELOG.md`, e as pendências resolvidas em `roadmap.md`.
- **Exemplos:** regenerar os diagramas dos exemplos afetados.

## Pronto quando

- Um teste remove a 1ª e a 2ª de três paralelas sem `id`, em qualquer ordem, e sobra a 3ª. Ele falha antes da correção.
- Trocar uma relação por duas passa num delta só, sem conflito, com remoção aceita e recusada.
- Em `telemedicina`, por sistemas e com âncora em `bp-agendar`, há `tele → as-agenda` e `gateway → tele`, e não há
  `gateway → as-agenda`; os nós e as distâncias são os de hoje. A base do teste fica em `tests/fixtures/`.
- Por sistemas e sem âncora, a fixture equivalente a `repos` tem ligações. `derive: false` volta ao resultado de hoje sem
  derivadas.
- Testes de render cobrem inferido, planejado, os dois juntos, os dois em esboço, e a etiqueta de pendência, em C4 e
  ArchiMate onde se aplica.
- `npm run ci`, `npm run gui:test` e o e2e da GUI passam, e a medição da base média não piora além do orçamento do P05.

## Deixado a quem constrói

- O desenho exato da marca `⚠︎` e da etiqueta, dentro do contraste dos dois temas.
- A organização do código da elevação (função própria ou dentro de `resolveArchimate`).
- **Ordem sugerida dos commits:** remoção errada primeiro e isolada, depois troca por duas, granularidade, marcas,
  pendência de visão, derivados e documentação.
