# P19 — Identidade visual e ergonomia da GUI

**Linha:** v0 no corte 1 (exceção à política do P00; feito, na `develop-v2` pelo
[#45](https://github.com/expersoft/archlens/pull/45); a v1 herda) e v1 no corte 2 (feito em 2026-12-28) ·
**Tamanho:** M · **Depende de:** P07 (feito) no corte 1; P03 no corte 2 · **Desbloqueia:** P09, P13 e P15 (telas
novas nascem sobre a identidade nova)

## Objetivo

Dar à GUI uma identidade própria, em que a única cor forte da tela é a do diagrama, e devolver ao diagrama o espaço
que hoje vai para a moldura: barras, laterais fixas e textos de desenvolvedor.

## Evidência

Avaliação feita em 2026-12-09 com `bin/archlens serve examples/loja-online/architecture`, a 1440 px, nos dois temas.
Mock da proposta (canvas privado do dono): telas clara e escura e a folha de cores, tipo e regras.

- **O diagrama fica com metade da largura.** As laterais fixas (`.side` 300 px e `.side.r` 340 px em
  `apps/gui/web/src/styles.css`) e os dois trilhos somam cerca de 730 px. No Panorama, os rótulos ficam com ~5 px.
  Antes do desenho há três faixas empilhadas: a barra de cima, a barra do diagrama e o aviso.
- **A barra do diagrama tem dez botões de mesmo peso** (`Diagram.tsx`, a partir da linha 34): modos de exibição,
  ações sobre o desenho, exportações e Apresentar misturados.
- **Textos de desenvolvedor na tela.** A conversa vazia diz `Suba com archlens serve <base> --llm anthropic`
  (`Conversation.tsx:134`). A busca promete "ou perguntar" mesmo com o LLM desligado. O aviso de legibilidade já chega
  à GUI pelo selo ⚠ com texto próprio e ações (`AlertBadge.tsx`); a `suggestion` crua de `scripts/lib/layout.mjs:87`
  continua no núcleo e na CLI.
- *Correção (2026-12-10):* a primeira avaliação rodou sobre um `apps/gui/dist` compilado em 2026-11-04. O banner com
  a `suggestion` crua e o "Agrupar tudo" na barra de cima já tinham sido resolvidos no código; os demais itens foram
  reconferidos numa build atual.
- **Ícones sem sistema.** Emoji no trilho (`Shell.tsx:151`) e glifos Unicode (ⓘ, ☀, ☾) que cada sistema desenha de um
  jeito, enquanto `icons.tsx` já tem SVG.
- **Dois botões de tema**, o da interface (`Shell.tsx:144`) e o do diagrama (`Diagram.tsx:110`), distinguidos só pelo
  `title`.
- **A cor da moldura compete com o diagrama.** `--accent: #2f6fde` pinta botão ligado, link e aba, e é quase a cor dos
  nós C4. Os rótulos de seção usam caixa alta espaçada em quase todo bloco (`.ph`, `.dp h3`, `.tag`, `.np-toggle`).
- **Detalhes menores:** toda visão salva começa com ★; a seleção continua no cartão quando o elemento não está na visão
  aberta, sem dizer isso; o status da barra de cima repete o seletor de base e a trilha; `narrow()`
  (`Shell.tsx:45`) só é lido na montagem; o foco do teclado é o contorno padrão do navegador.

## Direção

- **Moldura neutra:** papel `#F3F4F2`, painel `#FFFFFF`, linha `#DDE0E3`, cinza `#5F6670`, grafite `#22262B`. No tema
  escuro: `#16191D`, `#1E2227`, `#353B42`, `#9AA1AB`, `#E8EAED`.
- **O âmbar vira a lente.** `--sel` (`#E8A33D`) passa a ser a cor de destaque da interface. Ele marca o foco (seleção,
  visão aberta, aba, controle ativo e anel de teclado) e não decora nada. O azul sai da moldura, e o controle ligado
  fica neutro.
- **Uma família só:** Atkinson Hyperlegible Next, com a versão Mono para ids da base. Hierarquia por peso e tamanho, em
  frase normal, sem caixa alta.
- **Ícones SVG de um traço**, todos em `icons.tsx`.
- Os valores são ponto de partida, não decisão (ver Decisões).

## Escopo

### Corte 1 — moldura (só `apps/gui/web/`)

1. **Tokens** em `styles.css` para os dois temas, trocando `--accent` pela lente e criando `:focus-visible` próprio.
   As cores de camada não mudam (o teste de cores de camada continua conferindo com `render.mjs`).
2. **Fonte no repositório:** `.woff2` da Atkinson Hyperlegible Next e Mono servidos pela própria GUI, com a licença
   OFL. Nada de Google Fonts: a CSP (`default-src 'self'`) e o `AGENTS.md` proíbem recurso externo.
3. **Ícones:** trilho, tema, fechar e as setas passam a SVG de `icons.tsx`.
4. **Um botão de tema.** Por padrão o diagrama acompanha a interface; quem quiser separar escolhe isso num menu.
5. **Barra do diagrama agrupada:** um grupo de alternância (Fluxo, Rótulos, Legenda, Matriz), Animar, "Exportar" como
   menu (SVG, PNG) e Apresentar como ação principal. Ajustar e zoom vão para um controle no canto do diagrama.
6. **Cartão do elemento sobreposto:** abre quando algo é selecionado, flutua sobre o diagrama e fecha no Esc. O
   cabeçalho leva a cor da camada. Quando o elemento não está na visão aberta, o cartão diz isso.
7. **Explorador agrupado** por notação: C4 com os níveis recuados (Panorama, Contexto, Containers, Componentes) e
   ArchiMate com a cor de cada camada. Sem ★. O agrupamento deve prever as visões do P10 (deployment, capacidades).
8. **Textos:** estado vazio da conversa com o que ainda funciona; placeholder da busca conforme o LLM esteja ligado ou
   não; o selo de avisos com o visual novo. O status repetido da barra de cima sai.
9. **Largura:** as laterais reagem ao redimensionamento, não só à montagem.
10. **Spec da GUI atualizado** (`specs/2026-10-28-archlens-gui-design.md`) onde o cartão sobreposto e a barra
    agrupada mudam decisões registradas.

### Corte 2 — diagrama (`scripts/lib/render.mjs`, depois do P03)

Spec: [identidade visual, corte 2](../specs/2026-12-28-identidade-visual-corte-2-design.md). Ele decide os três pontos abaixo.

1. **A lente no diagrama:** o elemento selecionado ganha anel âmbar e halo; os vizinhos ficam cheios e o resto
   esmaece. Vale no HTML autônomo e na GUI.
2. **A mesma fonte dentro do documento do diagrama**, embutida sem rede, respeitando a CSP do iframe.
3. **Texto do aviso no núcleo:** decidir se a `suggestion` de `layout.mjs` ganha forma estruturada (código mais
   parâmetros) para a GUI e a CLI montarem o próprio texto.

## Fora do escopo

Mudar as cores das camadas ArchiMate ou dos tipos C4. Edição gráfica (P15). Telas de governança (P09). Logo e marca
de empresa (já existe o bloco `brand`).

## Critérios de aceite

- A 1440 px, com o cartão aberto, o diagrama ocupa pelo menos 75% da largura da janela.
- Nenhum emoji nem glifo Unicode como ícone na GUI; todo ícone vem de `icons.tsx`.
- Nenhuma requisição a outra origem para fontes; a CSP do host e a do diagrama ficam como o P07 deixou.
- Texto e controles com contraste de pelo menos 4,5:1 nos dois temas; foco do teclado visível em todo controle.
- A tela não mostra nome de flag, de opção da spec de visão nem de comando da CLI para quem navega.
- `npm run gui:test` e `npm --prefix apps/gui run test:e2e` passam. Os testes que conferem os glifos de tema
  (`Diagram.test.tsx`) e o texto da conversa vazia (`Conversation.test.tsx`) são reescritos, não apagados.
- Corte 2: selecionar um elemento esmaece os não relacionados no HTML autônomo (`file://`) e na GUI, e o HTML gerado
  continua sem recurso externo.

## Decisões a fechar no brainstorm

- **Linha do corte 1:** entrar em `develop-v2` antes do P00 abrir a v1 (a v1 herda, sem custo de forward-merge, mas
  é exceção à regra "v0 só recebe correção") ou na v1 logo depois do P00, em paralelo com o P02 e antes do P09 e do
  P15.
- Valores finais da paleta e da fonte; tamanho base do texto (hoje 14 px).
- Cartão sobreposto em toda largura ou só abaixo de uma largura; se a lateral fixa continua como opção.
- Tema único com diagrama acompanhando ou os dois temas independentes como hoje.
- Se o esmaecimento da lente é sempre ligado ou um modo, e como ele convive com Fluxo e Matriz.
- Corte 2: aviso estruturado no núcleo ou só reescrito na GUI.

## Obrigações do repositório

- Corte 1 mexe em `apps/gui/web/`: rodar `npm run gui:test` e o e2e. Não dar `allow-same-origin` ao iframe nem pôr
  manipulador `on*=` ou recurso externo no HTML gerado. archlens-ask: sem impacto esperado.
- Corte 2 mexe em `render.mjs` e talvez em `layout.mjs`: avaliar impacto no archlens-ask (cores, aviso, formato do
  `query --format md`), rodar `npm run ask` e `npm run check-ask`, e atualizar `INSTRUCTIONS.md` se o aviso mudar.
  Mudou o script do diagrama: o hash na CSP do documento e na do servidor acompanha.

## Prompt de partida

> Leia `docs/superpowers/roadmap-produto/README.md` e `P19-identidade-visual-da-gui.md`. Suba a GUI com
> `bin/archlens serve examples/loja-online/architecture` e confira a evidência nos dois temas. Peça ao dono o link do
> mock da identidade e use-o como referência. Conduza o brainstorm começando pela linha do corte 1; faça só o corte
> escolhido neste ciclo. Use a skill `frontend-design` para o acabamento visual.
