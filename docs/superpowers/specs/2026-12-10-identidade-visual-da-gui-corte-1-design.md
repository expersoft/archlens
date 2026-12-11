# Identidade visual da GUI, corte 1: a moldura

- **Data:** 2026-12-10
- **Brief:** [P19](../roadmap-produto/P19-identidade-visual-da-gui.md), corte 1
- **Revisão:** lido por um construtor independente antes da entrega; as decisões que saíram dessa leitura estão
  marcadas como *decisão do construtor do documento*.
- **Linha:** `develop-v2` (v0), antes do P00 abrir a v1. Decisão do dono: ele é o único usuário da GUI da 0.x, então
  a exceção à regra "v0 só recebe correção" não afeta ninguém, e a v1 herda a mudança ao nascer.
- **Referência visual:** canvas privado do dono com o mock (telas clara e escura, folha de cores e tipo) e um
  protótipo clicável do cartão. Peça o link ao dono. Este documento é a fonte das decisões; o mock é a imagem delas.

## Intenção

A GUI hoje parece um painel administrativo genérico, e a moldura disputa atenção e espaço com o diagrama. O azul de
destaque (`--accent: #2f6fde`) pinta botão ligado, link e aba, e é quase a cor dos nós C4. As laterais fixas tomam
cerca de 730 px a 1440 px de largura.

A ideia vem do nome do produto, uma lente: **a moldura fica neutra, a única cor forte da tela é a do diagrama (as
camadas ArchiMate e os tipos C4), e o âmbar marca só o que está em foco.**

## Metas

1. A moldura em grafite e papel, nos dois temas, com o âmbar (`--sel`) como única cor de destaque.
2. O diagrama ganha espaço: o cartão do elemento flutua sobre ele por padrão.
3. Um sistema só de ícones (SVG), uma família tipográfica só, hierarquia por peso e não por caixa alta.
4. Os dois temas continuam independentes, mas cada controle fica claro sobre o que muda.
5. O Explorador mostra as visões agrupadas por notação, com os níveis do C4 visíveis.
6. A tela não mostra instrução de CLI nem jargão da spec de visão para quem navega.

## Fora do escopo

- **Tudo dentro do iframe do diagrama** (`scripts/lib/render.mjs`, `layout.mjs`): a lente que esmaece os não
  relacionados, a fonte dentro do diagrama e o texto das `suggestion`. É o corte 2, depois do P03.
- Mudar as cores das camadas ArchiMate ou dos tipos C4. Os valores de `--biz`, `--app`, `--tech`, `--mot`, `--str`,
  `--impl`, `--oth` (e seus `-s`) ficam como estão; o teste que os confere com `render.mjs` continua passando sem
  mudança.
- Telas do Planejar além do que a troca de tokens, fonte e ícones já leva a elas (ver "Planejar" abaixo).
- Logo de empresa: o bloco `brand` continua igual.

## Anti-metas

- **Âmbar como decoração.** Ele aparece só em seleção, item ativo, aba ativa, controle ligado e anel de foco. Se um
  elemento âmbar não indica foco ou estado, está errado.
- **Recurso externo.** Nenhuma fonte, ícone ou CSS de outra origem. A CSP do host (`default-src 'self'`,
  `apps/gui/server/headers.mjs`) e a regra do `AGENTS.md` continuam como o P07 deixou.
- **Regressão de segurança do iframe.** Nada de `allow-same-origin`, nem leitura do iframe pelo host. O tema do
  diagrama continua indo pela ponte (`send(frame, { type: 'theme' })`).
- **Apagar testes para passar.** Testes que conferem glifos ou textos que mudam são reescritos para o novo
  comportamento.

## Decisões tomadas

### Linha

Corte 1 em `develop-v2`, numa worktree própria criada a partir dela. O PR vai para `develop-v2`.

### Cores

Tokens novos em `apps/gui/web/src/styles.css`. Os nomes atuais (`--bg`, `--panel`, `--ink`, `--muted`, `--line`)
continuam, com valores novos; `--accent` deixa de ser azul.

| Papel | Token | Claro | Escuro |
|---|---|---|---|
| Fundo (papel) | `--bg` | `#F3F4F2` | `#16191D` |
| Painel | `--panel` | `#FFFFFF` | `#1E2227` |
| Linha | `--line` | `#DDE0E3` | `#353B42` |
| Texto secundário | `--muted` | `#5F6670` | `#9AA1AB` |
| Texto e ação principal | `--ink` | `#22262B` | `#E8EAED` |
| Lente (foco) | `--sel` | `#E8A33D` | `#E8A33D` |
| Lente clara (fundo de ativo e de aviso) | `--sel-soft` (novo) | `#FBF1DF` | `#33270F` |
| Texto sobre lente clara | `--sel-ink` (novo) | `#5C3D06` | `#F2D49A` |
| Fundo de grupo segmentado | `--seg` (novo) | `#E9EBEC` | `#2A2F35` |
| Borda de controle | `--line-strong` (novo) | `#80878F` | `#737A83` |
| Lente em traço fino | `--sel-line` (novo) | `#B26F00` | `#E8A33D` |

*Decisão do construtor do documento (revisão):* `--line` (cerca de 1,3:1) fica para divisões e bordas de painel, que
não são controles. Bordas de botão, campo e grupo segmentado usam `--line-strong` (pelo menos 3:1 sobre `--panel` e
`--bg`). O âmbar `#E8A33D` não passa de 3:1 sobre o claro como traço fino, então anel de foco, sublinhado de aba e a
barra de 3 px do item ativo usam `--sel-line`. `--sel` fica para preenchimentos e halos. Razões medidas: `--line-strong` 3,63 sobre
`--panel`, 3,29 sobre `--bg` e 3,04 sobre `--seg` no claro, 3,69 sobre `--panel`, 4,06 sobre `--bg` e 3,11 sobre `--seg` no escuro; `--sel-line` 4,06 sobre
`--panel`, 3,68 sobre `--bg` e 3,63 sobre `--sel-soft` no claro, 7,41 no escuro; `--muted` 5,26 a 6,14 e
`--sel-ink` acima de 8 nos dois temas.

- **`--accent` passa a ser a lente** (igual a `--sel`). Revise cada uso de `var(--accent)` no CSS e nos componentes:
  onde era "estado ligado ou ativo", vira o padrão neutro abaixo; onde era foco ou seleção, fica âmbar; onde era link
  de texto, vira `--ink` sublinhado.
- **Controle ligado é neutro.** Em grupos segmentados (`.seg`, alternâncias da barra), o botão ligado tem fundo
  `--panel`, borda de 1 px `--line-strong` e texto em negrito sobre o fundo `--seg`. Não é âmbar nem azul.
- **Ação principal** (Apresentar, Aplicar, enviar): fundo `--ink`, texto `--panel`, negrito. No escuro isso dá botão
  claro com texto escuro.
- **Item ativo em lista** (visão aberta no Explorador, item do histórico): fundo `--sel-soft` e barra âmbar de 3 px à
  esquerda (`box-shadow: inset 3px 0 0 var(--sel-line)`).
- **Aba ativa:** sublinhado de 2 px em `--sel-line`.
- **Foco do teclado:** `:focus-visible { outline: 2px solid var(--sel-line); outline-offset: 2px }` em todo controle,
  substituindo os `outline: 0` atuais. Onde um controle hoje troca o contorno por fundo (`.menu .mi:focus`), mantenha o
  fundo e acrescente o anel.
- **Avisos** (`--warn-bg`, `--warn`) passam a ser `--sel-soft` e `--sel-ink`. Erro (`#c0392b`) e as cores de mudança
  do delta (adicionado, alterado, removido) ficam.
- Sombra só em sobreposição (cartão flutuante, menus, diálogos): `0 12px 32px rgba(34,38,43,.14)` no claro,
  `rgba(0,0,0,.45)` no escuro.

### Tipografia

- **Atkinson Hyperlegible Next** (400, 500, 700) para toda a interface, e **Atkinson Hyperlegible Mono** (400) para
  ids da base e código. As duas têm licença OFL.
- **Servidas pela própria GUI.** O `.woff2` entra no build do Vite (por exemplo, pelos pacotes `@fontsource` das duas
  famílias, importados em `main.tsx`), saindo da mesma origem. A licença acompanha (`web/public/fonts/OFL.txt`,
  copiado para o build). Pilha de reserva: `system-ui, sans-serif` e `ui-monospace, monospace`.
- **Tamanho base continua 14 px.** Escala: 19 (título do cartão), 14 (corpo), 13,5 (listas e títulos de seção), 12,5
  (secundário), 11,5 (rótulo pequeno e chip). Números em contagens com `font-variant-numeric: tabular-nums`.
- **Sem caixa alta.** Os rótulos de seção hoje em caixa alta espaçada (`.ph`, `.tag`, `.dp h3`, `.np-toggle`,
  `.history .k`, `.answer h4`, `.delta-panel h3`, `.doc-win-nav-t`) passam a frase normal em negrito 13,5 px, sem
  `letter-spacing`.
- **Títulos que repetem o ícone saem.** "Detalhes", "Explorador" e "Conversa e histórico" no topo dos painéis não
  aparecem mais; o ícone do trilho e o conteúdo bastam.

### Ícones

- Todos os ícones vêm de `apps/gui/web/src/icons.tsx`: SVG de traço 1,5 px, `currentColor`, `aria-hidden`, com
  `aria-label` no botão. Saem os emoji do trilho (💬 e 🗂, `Shell.tsx:151`), os glifos ⓘ, ☀ e ☾ e o ⚠ do selo de
  avisos.
- Ícones novos: conversa, visões (camadas empilhadas), histórico, sol, lua, fechar, alfinete, mais, menos, seta para
  baixo (menus), play (Animar), aviso.
- **A marca** (`ArchlensMark`) troca a lupa azul pelo círculo com o ponto âmbar do mock. Geometria, em `viewBox="0 0
  22 22"`: círculo de centro (11, 11), raio 9, sem preenchimento, traço de 2 em `currentColor` (grafite no claro,
  `--ink` no escuro); ponto preenchido de centro (13,5; 8,5), raio 3,6, em `--sel`. O `public/favicon.svg` passa a
  ser essa mesma marca, com o traço em `#22262B` fixo (*decisão do construtor do documento*).

### Cartão do elemento

Comportamento aprovado pelo dono no protótipo.

- **Flutuante por padrão.** Ao selecionar um elemento (no diagrama, no Explorador ou por uma busca), o cartão aparece
  sobre o lado direito do diagrama: 360 px de largura, 16 px das bordas do diagrama, borda `--line`, raio 10 px e
  sombra. O diagrama não muda de tamanho.
- **Fechar é limpar a seleção.** Esc dentro do diagrama e clique no fundo dele já fazem isso hoje: `render.mjs`
  chama `clearTrace()`, que manda `select(null)` ao host, e `App.onEvent` zera `selected`. O × do cabeçalho faz o
  mesmo pelo host: zera `selected` e manda ao iframe a mensagem que tira o destaque (a mesma que o host já usa para
  selecionar a partir do Explorador). Flutuante, sem seleção, o cartão some; fixado, mostra o convite.
- **Ctrl+Alt+B (e Ctrl+Shift+B) esconde e mostra o cartão sem mexer na seleção**, reaproveitando o estado
  `archlens-right` que já existe: escondido, o cartão não aparece em nenhum modo e, fixado, a coluna some e o
  diagrama volta à largura cheia; mostrar de novo traz o cartão da seleção atual. Selecionar outro elemento com o
  cartão escondido mostra o cartão de novo, como hoje o `rightRequest` faz (*decisão do construtor do documento*).
- **Fixar.** Um botão de alfinete no cabeçalho prende o cartão como coluna à direita, como é hoje, e o diagrama
  encolhe para caber. Clicar de novo solta. A escolha é lembrada entre sessões (`useStoredState`, chave nova, por
  exemplo `archlens-card-pinned`) e vale para todas as visões.
- **Fixado e sem seleção**, a coluna mostra um convite: "Clique num elemento do diagrama para ver o que ele é e com
  quem se relaciona." **Flutuante e sem seleção**, o cartão some.
- `canHideRight` continua valendo: com um editor sujo no cartão, nem o ×, nem o atalho, nem a troca de seleção vinda
  do iframe o fecham (hoje a GUI já pergunta antes de descartar; mantenha o mesmo caminho).
- **O trilho direito** (botão ⓘ) sai. O cartão abre pela seleção e pelo atalho.
- **Cabeçalho na cor da camada** do elemento: fundo `--{camada}`, borda inferior de 1,5 px `--{camada}-s`, nome em 19
  px negrito e o tipo abaixo ("Componente de aplicação, sistema de software no C4"). O mapeamento de camada já existe
  (`labels.ts`, `NodePanel`).
- **Elemento fora da visão aberta.** Quando a seleção não está na visão atual (trocar de visão mantém a seleção), o
  cartão diz "Não aparece nesta visão" no lugar da seção de relações da visão.
- O conteúdo do cartão (relações, na base, documentação, edição no Navegar editável) continua o de hoje, com os novos
  tokens e títulos. Este corte não reorganiza as seções.

### Barra do diagrama e controle do canto

- **Barra** (`Diagram.tsx`), da esquerda para a direita: a trilha de navegação (hoje na linha de cima, `.trail`, e o
  título da visão) passa a morar à esquerda da barra, liberando uma faixa; depois um espaço; um grupo segmentado de
  alternância (Fluxo, Rótulos, Legenda, Matriz); Animar (com ícone de play); "Agrupar tudo" quando houver; o selo de
  avisos; **Exportar** como menu com "SVG" e "PNG"; e **Apresentar** como ação principal.
- **Controle do canto**, flutuando no canto inferior esquerdo do diagrama: Ajustar e o **tema do diagrama** (ícone de
  sol ou lua, `aria-label` "Tema do diagrama: claro" ou "escuro"). Sem + e −: o `Act` de `bridge.ts` não tem comando
  de zoom, e criar um é corte 2. Glossário (`glossary`), se tiver botão hoje, vai para o menu Exportar ou fica ao lado
  de Animar, como o construtor achar melhor.
- O selo de avisos (`AlertBadge`) continua com as mesmas ações e textos. Muda o visual: fundo `--sel-soft`, texto
  `--sel-ink`, ícone de aviso SVG.
- Os nomes acessíveis dos botões continuam os mesmos (Apresentar, Exportar SVG dentro do menu, Agrupar tudo, Alternar
  tema do diagrama pode virar "Tema do diagrama"), para os testes e o e2e acharem os controles; onde mudar, ajuste o
  teste.

### Temas

- **Dois temas independentes**, como hoje. O da interface fica na barra de cima (sol ou lua, SVG). O do diagrama fica
  no controle do canto.
- **Regra de herança invertida.** Hoje a interface herda o tema gravado do diagrama (`theme.ts`). Passa a ser: a
  interface usa a escolha dela, ou o tema do sistema; o diagrama usa a escolha dele, ou, se nunca houve escolha, o
  tema atual da interface (seguindo-o enquanto não houver escolha). A chave `archlens-theme` do diagrama continua a
  mesma, para não perder a escolha de quem já tem.
- Apresentar e Exportar usam o tema do diagrama, como hoje.

### Explorador

- **Visões salvas agrupadas por notação**: "C4" e "ArchiMate". A notação sai de `spec.notation`; sem ele, do `level`
  (os níveis C4 de `references/views.md`), e sem os dois, ArchiMate. Vale para visões salvas e sugeridas.
- **No grupo C4**, as visões de Contexto, Containers e Componentes aparecem recuadas sob o Panorama, com uma guia
  vertical, mostrando a descida de nível. Dinâmico e as outras ficam sem recuo. O recuo segue o nível, não o sistema
  em foco.
- **No grupo ArchiMate**, as visões de uma camada só mostram um quadradinho com a cor da camada antes do nome. Uma
  visão é de camada só quando `spec.layers` tem exatamente uma camada ou quando o `viewpoint` é de camada: `business`
  → `--biz`, `application` e `application-cooperation` → `--app`, `technology` → `--tech`, `strategy` → `--str`,
  `motivation` → `--mot`, `implementation-migration` → `--impl`. `implementation-deployment` e os de travessia não
  ganham quadradinho (*decisão do construtor do documento*).
- **Sem ★.** O título longo com " — " vira duas linhas: o nome do nível ou do recorte em cima, o resto em 12 px
  `--muted` embaixo (separar no primeiro " — ").
- A visão aberta usa o estilo de item ativo. As visões sugeridas e a árvore de elementos ficam abaixo, como hoje, com
  os novos títulos.

### Barra de cima

Marca, seletor de base, Navegar e Planejar (quando ligado), busca, notação, tema da interface. **O status à direita
deixa de repetir base e visão**: o `shownStatus` de `App.tsx` hoje cai em `"<base> · <visão>"` quando não há nada a
dizer; esse último caso sai, e a área fica vazia. Erros e avisos que já passam por ela (`hist.error`, `notice`: "nada
encontrado para…", `LOCKED_SAVE`, erros de busca e de carga) continuam no mesmo lugar, com o mesmo texto (*decisão do
construtor do documento*). O progresso de carga (barra fina e "Carregando…" com Cancelar) continua.

### Textos

- **Busca:** com o LLM desligado, o placeholder é "Buscar elemento pelo nome (Ctrl+K)"; com ele ligado, continua
  "Buscar elemento ou perguntar… (Ctrl+K)".
- **Conversa vazia, com a busca em texto desligada:** "A busca por nome funciona. Para fazer perguntas em texto livre,
  quem administra precisa ligar um modelo de linguagem." O motivo técnico (`offReason`, hoje no texto) vai para o
  `title` do aviso, não para o texto visível. Ajuste o teste de `Conversation.test.tsx`.
- **Conversa vazia, com a busca ligada:** um convite de uma linha ao lado da caixa, por exemplo "Pergunte o que
  sustenta um produto, o que depende de um sistema ou o que mudou."

### Largura

As laterais reagem ao redimensionamento: abaixo de 1100 px, a lateral esquerda fecha e o cartão fixado volta a
flutuar (sem mudar a escolha guardada); acima, voltam ao que estava. O cartão fixado também flutua quando o diagrama ao lado dele
ficaria com menos de 760 px (janela menos o trilho, a lateral esquerda aberta e os 360 px do cartão): abaixo disso a
barra do diagrama não cabe numa linha. Flutuando por largura e sem seleção, o cartão some, como qualquer cartão
flutuante (*decisão da revisão final*). Hoje `narrow()` (`Shell.tsx:45`) só é lido na
montagem.

### Planejar

Recebe só o que vem de graça: tokens, fonte, ícones, títulos sem caixa alta, foco visível, botão de enviar como ação
principal. O layout do Planejar (chat, prévia, painel do delta) não muda neste corte.

### Spec da GUI

Atualizar `docs/superpowers/specs/2026-10-28-archlens-gui-design.md`, seção "Front": o cartão flutuante com alfinete
no lugar da lateral fixa, a barra agrupada, o controle do canto, o tema do diagrama nele e a nova regra de herança.
Uma nota no topo aponta para este documento.

## Critérios de aceite

1. A 1440 × 900, com o cartão flutuante aberto e a lateral esquerda aberta, o iframe do diagrama tem pelo menos 75% da
   largura da janela. Com o cartão fixado, a meta não vale. A conta é apertada (trilho de 44 px mais lateral de 300 px
   deixam cerca de 76%), então a lateral esquerda não cresce; o mock usa 280 px.
2. Nenhum emoji nem glifo Unicode como ícone na GUI (Navegar e Planejar); todo ícone vem de `icons.tsx`.
3. Nenhuma requisição a outra origem ao carregar a GUI (conferido no e2e pela lista de requisições). A CSP não muda.
4. Contraste de pelo menos 4,5:1 para texto e 3:1 para bordas de controle (`--line-strong`) e indicadores de foco e
   de estado (`--sel-line`), nos dois temas. Divisões de painel (`--line`) não entram na conta.
5. Todo controle focável mostra o anel âmbar ao receber foco pelo teclado.
6. Nenhum texto visível com nome de flag, de opção de spec de visão ou de comando da CLI.
7. O cartão: flutua por padrão, fixa e solta pelo alfinete, lembra a escolha depois de recarregar, some quando o ×
   limpa a seleção, esconde e volta pelo atalho sem perder a seleção, e não fecha com editor sujo. Há testes para cada
   um.
8. Trocar o tema da interface não muda o do diagrama depois de o diagrama ter um tema escolhido; antes disso, o
   diagrama acompanha. Há teste.
9. `npm run gui:test`, `npm --prefix apps/gui run test:e2e`, `npm run lint` e `npm run ci` passam.

## Deixado ao construtor

- A forma de empacotar as fontes (pacote `@fontsource` ou arquivos copiados para `web/public`), desde que saiam da
  mesma origem, com licença, e passem no `npm audit` do CI.
- O desenho exato de cada ícone SVG.
- Como o clique no fundo do diagrama chega ao host, se a ponte já oferecer um evento que sirva.
- A ordem dos commits e a divisão em tarefas no plano.
- Ajustes finos de espaçamento e tamanho vistos na GUI rodando, desde que dentro da escala e dos tokens acima.

## Obrigações do repositório

- Mexe em `apps/gui/web/`: rodar `npm run gui:test` e o e2e; conferir a ponte com o iframe e a forma de `viewData` e
  do cartão (AGENTS.md, "GUI: avalie o impacto").
- Não toca `render.mjs`, `query*.mjs`, `view-build.mjs`, `store/`, `references/` nem as skills.
- archlens-ask: sem impacto. Prompts da GUI: sem mudança em `references/views.md` nem nas skills, então
  `npm --prefix apps/gui run prompt` não é necessário.
