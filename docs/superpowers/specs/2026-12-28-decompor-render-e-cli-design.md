# P03: `render`, CLI e `layout` em partes, com o cliente do diagrama testável

- **Data:** 2026-12-28
- **Plano do roadmap:** [P03](../roadmap-produto/P03-decompor-render-e-cli.md) · **Linha:** v1 (`next`)
- **Tamanho:** médio, em quatro PRs
- **Situação:** recorte e abordagem escolhidos pelo dono em 2026-12-28; à espera da aprovação deste texto

## Por quê

Três arquivos do núcleo concentram responsabilidades demais: `render.ts` (1.315 linhas), `cli.ts` (1.060) e `layout.ts` (1.059).
O pior caso é o cliente do diagrama, o código que roda no navegador: cerca de 530 linhas guardadas como texto dentro de
`render.ts`. O lint e os tipos não o veem, e só os testes com navegador o exercitam. Ele grava `innerHTML` em seis pontos, com
escape feito à mão e sem teste unitário.

A edição gráfica (P15), o destaque no diagrama (P19, corte 2) e as visões novas (P10) vão mexer nesses arquivos. Este plano vem
antes para que cada uma mexa em partes pequenas e testadas.

## Metas

1. O cliente é um conjunto de módulos TypeScript, com lint, tipos e testes unitários.
2. Todo ponto que grava `innerHTML` tem teste com texto hostil vindo da base.
3. `render`, `layout` e CLI ficam divididos por responsabilidade. Arquivo escrito à mão com mais de 400 linhas nessas três partes
   só com o motivo escrito no topo dele.
4. Só o `main` da CLI encerra o processo por erro. A exceção é o Ctrl+C do `serve`, que continua como está.
5. Quem usa não percebe a mudança (ver "O que tem de ficar igual").

**Fora:** mudar visual, comportamento, comandos ou mensagens; `merge.ts` e o conector `gbrain-mcp.ts`, que ainda recebem correções da
0.x e têm partes muito dependentes entre si (no caso do segundo, o P16 e o P17 ainda definem o papel dele); reescrever algoritmos do layout;
corrigir defeito achado no caminho, que é registrado e tratado à parte.

**O que seria fracasso:** um diagrama ou uma mensagem que muda sem aviso; quem instala precisar compilar algo; um diagrama que deixa de
abrir por causa da política de segurança (CSP).

## O que tem de ficar igual

| Item | Regra |
|---|---|
| SVG, CSS, marcação e dados do HTML | idênticos byte a byte |
| Script do cliente e o hash dele na CSP | mudam no PR 1 e em nenhum outro |
| Comportamento do cliente | o mesmo: os testes de navegador passam sem mudar nenhuma asserção de comportamento |
| `window.archlens` | os mesmos nomes; a conferência visual e os testes usam |
| CLI | mesma saída, mesmo texto de ajuda, mesmo código de saída e mesmos arquivos gravados |
| Entradas públicas | `scripts/lib/index.ts`, `render.ts` e `layout.ts` exportam os mesmos nomes, dos mesmos caminhos |
| Desempenho | o job "Regressão de desempenho" fica verde nos quatro PRs |

## Abordagens

**Até onde ir** (escolha do dono)

| | Prós | Contras |
|---|---|---|
| A. Só `render` e CLI | menor | `layout` continua inteiro, e o P10 vai mexer nele |
| **B. `render`, CLI e `layout`** (escolhida) | o `layout` tem divisões claras, e nenhuma correção da 0.x o tocou desde a 0.7.0 | um PR a mais |
| C. Também `merge` e `gbrain-mcp` | núcleo inteiro abaixo do limite | portar correções da 0.x fica manual onde elas ainda acontecem |

**Como o cliente vira módulos** (escolha do dono)

| | Prós | Contras |
|---|---|---|
| **A. Módulos TypeScript e um arquivo gerado, versionado** (escolhida) | módulos de verdade; cada parte testável; nada a compilar na instalação | `esbuild` como dependência de desenvolvimento; um comando a rodar ao mudar o cliente |
| B. Módulos montados ao rodar | nada gerado no repositório | montador próprio; função experimental do Node; custo a cada início |
| C. JavaScript puro, juntado em ordem | sem ferramenta nova | escopo compartilhado; não dá para testar uma parte sozinha |

**Quando** (escolha minha): agora, sem esperar o fim da 0.x. Desde a 0.7.0, nenhuma correção da 0.x tocou `render` ou `layout`, e uma tocou
a CLI. Portar à mão custa pouco.

## Rede de proteção

Vem antes de qualquer divisão, no PR 1: `npm run same-output -- <ref>` compara esta árvore com a de `ref` (por padrão, `origin/next`).

- **HTML:** todas as visões salvas e sugeridas das bases de `tests/fixtures/` e `examples/`, no modo comum, no embutido e em prévia de
  delta, mais o mapa resumido de uma base sintética. Compara byte a byte.
- **Layout:** as mesmas visões, com as posições em JSON.
- **CLI:** uma lista de comandos que cobre os 20 comandos e seus erros, em pastas temporárias. Compara saída, erro, código e arquivos, depois
  de trocar por marcas o que muda a cada rodada: datas, caminhos temporários e identificadores de pedido. O `serve` fica com os testes dele.
- `--ignore-client` deixa de fora só o conteúdo do script do cliente e o hash dele. Só o PR 1 a usa.

É uma ferramenta de PR, como o `npm run same-js` que já existe, e não um teste da suíte: a comparação só faz sentido contra outra versão.

## PR 1: cliente do diagrama

```
scripts/lib/render/
  client/            módulos do navegador
    main.ts          liga as partes e publica window.archlens
    state.ts         visão atual, seleção, zoom de cada visão, animação em curso
    dom.ts           atalhos de busca e escape
    theme.ts  views.ts  zoom.ts  trace.ts  play.ts  export.ts  keys.ts  bridge.ts
    card.ts  drawer.ts  matrix.ts      cada um separa "montar o HTML" (função pura) de "pôr na tela"
  client.gen.ts      gerado: o cliente num texto só
  messages.ts        as mensagens trocadas com a GUI, só tipos
```

- **Geração:** `npm run client` junta os módulos com o `esbuild` (versão fixa), sem minificar, para o diff continuar legível.
  `npm run check-client` acusa arquivo desatualizado e entra no `npm run ci` e no job "Lint e derivados".
- **`client.gen.ts` é um módulo `.ts`,** porque `scripts/lib` só aceita `.ts`. O gerador escapa o que quebraria o texto e confere que o texto
  lido de volta é o que o `esbuild` produziu. O lint o ignora.
- **Tipos:** `client/` tem `tsconfig` próprio, que conhece o DOM, e sai do da raiz. `npm run typecheck` roda os dois.
- **CSP:** o hash continua calculado do texto que vai para o HTML; nada muda em como a GUI o recebe.
- **Dados:** o cliente usa o tipo `ViewData` que o `render` já exporta. Um campo que muda de nome passa a quebrar os tipos, e não a tela.
- **Mensagens com a GUI:** `messages.ts` passa a ser a definição única, usada pelo cliente e por `apps/gui/web/src/bridge.ts`. A GUI continua
  conferindo cada mensagem que recebe.
- **Fronteira:** o código da tela da GUI não pode importar `scripts/lib/index.ts`, que traz módulos do Node. Ele ganha uma segunda entrada
  pública, `scripts/lib/browser.ts`, que só exporta tipos e não importa nada do Node. O lint, `tests/core-boundary.test.mjs` e o `AGENTS.md`
  passam a prever essa entrada.
- **Testes unitários:** em `tests/client-*.test.mjs`, com `node:test`. O `jsdom` entra como dependência de desenvolvimento da raiz, na versão
  que a GUI já usa.

| O que se testa | Como |
|---|---|
| Escape nos seis pontos com `innerHTML` | nomes, descrições, propriedades, tags, tecnologia, perguntas, motivos e tipos com `<img onerror>`, aspas e `</script>`; nenhum elemento nem atributo novo aparece |
| Documentação do nó | é o único HTML que entra pronto, já tratado pelo `markdown-it`; o teste fixa que só ela entra assim |
| Rastreio | quem sustenta e quem é sustentado, em C4, ArchiMate e no mapa resumido, inclusive com ciclos |
| Navegação | troca de visão, endereço com `#`, visão inexistente |
| Ponte | ignora mensagem de outra origem ou desconhecida; só executa as ações listadas; não envia nada fora do modo embutido |

O número da pergunta (`q.n`) é o único valor que hoje entra sem escape. Conferido em 2026-12-28: ele não vem do arquivo do plano, porque a
prévia refaz o plano e renumera. Passa a ser escapado também, sem mudar a saída.

Três trechos de `tests/render.test.mjs` procuram linhas exatas do código do cliente (a lista de ações aceitas e a conferência de origem). Não são
asserções de comportamento: os testes da ponte os substituem, e provam a mesma coisa executando.

Zoom, arrasto, tela cheia e exportação dependem do navegador de verdade e continuam nos testes com Chromium.

## PR 2: `render`

`render.ts` continua sendo a entrada e passa a só reexportar.

| Arquivo em `render/` | Conteúdo |
|---|---|
| `svg.ts` | escape, arredondamento, marcadores, linhas de texto, marcas de estado e de prévia |
| `c4.ts`, `archimate.ts` | nós, limites, grupos e faixas de cada notação |
| `edges.ts`, `legend.ts` | linhas; legenda e glossário |
| `view-data.ts` | `viewData` e os tipos dela |
| `page.ts` | a página, a CSP e o aviso de visões que ficaram de fora |
| `styles.ts` | as folhas de estilo |

Quem lê `render.ts` como texto passa a ler `styles.ts`: `scripts/gen-ask.mjs` (cores do tema) e o teste de cores de camada da GUI.

## PR 3: `layout`

`layout.ts` continua sendo a entrada: `layoutView`, a escolha de estilo e a medida de legibilidade.

| Arquivo em `layout/` | Conteúdo |
|---|---|
| `text.ts` | fontes, medidas e quebra de linha |
| `types.ts` | `LaidView` e o que a compõe |
| `elk.ts` | o motor, carregado só ao desenhar |
| `c4.ts`, `map.ts` | C4; mapa resumido |
| `archimate-flow.ts`, `archimate-bands.ts`, `archimate-mix.ts` | um por estilo |
| `grid-router.ts` | o traçador de rotas do estilo misto |

Funções grandes mudam de arquivo inteiras. Dividi-las por dentro mudaria o algoritmo, o que está fora.

## PR 4: CLI

`scripts/cli.ts` fica com a leitura dos argumentos, a abertura da base e a escolha do comando. O resto vai para `scripts/lib/cli/`.

```ts
interface Command {
  name: string;
  /** Como a base é aberta antes de rodar. */
  base: 'none' | 'existing' | 'create';
  preview?: boolean;                        // aceita --delta e --plan
  run(ctx: CommandContext): Promise<number>; // o código de saída
}
```

- **Um arquivo por comando** em `scripts/lib/cli/commands/`. O que vários usam (relato de problemas, caminhos, gravação atômica, prévia)
  fica em módulos ao lado.
- **Ajuda:** o texto continua num arquivo só, `help.ts`, porque as seções dela agrupam comandos. Um teste confere que todo comando registrado aparece
  nela, e o contrário. `tests/entry.test.mjs` e o cabeçalho de `docs/cli.md`, que citam `scripts/cli.ts`, passam a citar `help.ts`.
- **Erros:** `fail()` passa a lançar `CliError(mensagem, código)`, e só o `main` escreve e encerra. No
  sucesso, ele só define o código de saída, para o `serve` seguir rodando. Hoje `fail()` encerra o processo mesmo
  dentro de um `try`; como exceção, o `catch` em volta a pegaria e poderia trocar o código. Exemplo: `apply --receipts` com um arquivo
  inexistente sai com 1 e passaria a sair com 2. Por isso, todo `catch` da CLI repassa um `CliError` sem tocar nele, e cada caso desses ganha
  teste antes da mudança.
- **`migrate`:** a conversão no lugar (cópia, conferência, troca de pastas e volta atrás) desce para o núcleo, em
  `scripts/lib/migrate-base.ts`, com testes próprios para a volta atrás.
- **`remote` e `apply --receipts`:** ficam na CLI. O brief sugeria descê-los, mas a regra já está no conector; o que sobra é texto para a pessoa.
- **`serve`:** é o único que segue rodando; o tratamento de Ctrl+C vai junto com ele, sem mudança.

## Correções que chegam da 0.x

Uma correção da 0.x em `render.mjs`, `layout.mjs` ou `archlens.mjs` vai dar conflito, e quem faz o forward-merge a refaz no arquivo novo. Cada PR
acrescenta ao `CONTRIBUTING.md`, ao lado da nota que já existe para `scripts/archlens.mjs`, a tabela "trecho antigo → arquivo novo". Ela sai
quando a 0.x acabar.

## Critérios de aceite

- `npm run same-output` sem diferenças nos PRs 2, 3 e 4, e só com `--ignore-client` no PR 1.
- `tests/cli.test.mjs` e os testes de navegador passam sem mudança de asserção de comportamento.
- Os seis pontos com `innerHTML` estão cobertos: tirar o escape de qualquer um derruba um teste.
- `npm run ci`, `npm run gui:test`, o e2e da GUI e o job de desempenho verdes em cada PR.
- `npm run check-ask` sem mudança nos gerados: archlens-ask sem impacto.
- Uma instalação sem as dependências de desenvolvimento desenha e serve como hoje.

## Decisões minhas, para conferir na leitura

1. A comparação de saída é uma ferramenta de PR, e não um teste da suíte.
2. O arquivo gerado não é minificado. O HTML pode crescer ou encolher alguns KB, e o PR 1 informa quanto.
3. O `jsdom` entra na raiz, em vez de os testes do cliente irem para a GUI: o cliente é do núcleo e roda sem ela.
4. A GUI ganha uma segunda entrada pública, só de tipos.
5. O fluxo de recibos do gbrain fica na CLI.
6. A ordem é cliente, `render`, `layout` e CLI. Os três primeiros mexem no mesmo desenho; a CLI é independente e pode trocar de lugar.
