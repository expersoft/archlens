# P20 — Árvore da arquitetura e tela inicial da GUI

**Situação (2026-12-24):** feito; ver o [spec](../specs/2026-12-24-arvore-e-tela-inicial-design.md) e a
[medição](../../desempenho/medicao-3.md) · **Linha:** v0, como exceção (decidido em 2026-12-23; a v1 herda) ·
**Tamanho:** M · **Depende de:** P05 (medição) e P19 corte 1 (feito) · **Desbloqueia:** uso da GUI em bases médias e grandes

O texto abaixo é o pedido como foi registrado em 2026-12-14.

## Objetivo

Deixar a pessoa abrir uma base sem esperar o diagrama da empresa inteira e chegar a qualquer diagrama a partir de um
nó da arquitetura, escolhido numa árvore.

## Pedido do dono (2026-12-14)

1. A tela inicial pode não abrir no panorama completo; quem quiser navega até ele.
2. Uma terceira aba na lateral, com a árvore da arquitetura corporativa: navegar pelos nós e pedir os gráficos a
   partir de um nó específico.

## Evidência

- **A abertura é lenta por causa da visão inicial.** `pickInitialView` (`apps/gui/web/src/pick.ts`) escolhe a primeira
  landscape salva. Na base sintética pequena (50 sistemas), o catálogo responde em 43 ms, mas abrir a GUI leva 57 s
  (json) e 78 s (markdown), contra um orçamento de 1 s: é o tempo do panorama
  (medição do P05, commit `d081849`).
- **Na base média (200 sistemas) o panorama falha:** o layout estoura a pilha e a rota responde HTTP 500. Como a
  GUI abre nele, a primeira tela fica sem diagrama: no navegador, nenhum apareceu em 300 s. O que a tela mostra no
  lugar não foi conferido ([medição do P05](../../desempenho/medicao-1.md)).
- **Depois do ciclo 2 do P05** as duas evidências acima mudaram: a GUI abre com um mapa resumido em 1,0 s na média e 2,5 s na pequena, e o panorama completo da
  pequena sai em 6,8 s ([medição 2](../../desempenho/medicao-2.md), json). Rever no brainstorm o que ainda falta à tela inicial.
- **Os recortes são rápidos.** Na base pequena, a visão de uma unidade, a interseção de duas e o contexto de um sistema
  comum ficam entre 0,2 s e 0,4 s no navegador; na média, entre 0,3 s e 0,9 s.
- **Já existe uma árvore, mas escondida e sem os grupos.** O Explorador (`Explorer.tsx`) mostra os elementos abaixo da
  lista de visões, separados por camada e aninhados por `parent`. O `group` (unidade de negócio) vem no catálogo e não
  é usado. Clicar numa linha só seleciona o elemento.
- **Os gráficos a partir de um nó também existem:** `actionsFor` (`apps/gui/server/navigation.mjs`) já monta abrir
  grupo, contexto, containers, camadas, dependentes, matriz e foco.

## Escopo

1. **Tela inicial sem panorama:** abrir a base sem pedir um diagrama pesado, com um caminho visível para o panorama.
2. **Terceira aba na lateral**, ao lado de Conversa e Explorador, com a árvore da arquitetura.
3. **Pedir um gráfico a partir do nó**, reusando `actionsFor`, sem duplicar a regra no front.
4. **Destino da árvore atual do Explorador:** sai de lá ou continua.
5. **Base grande:** a árvore continua fluida com cerca de 1 000 sistemas e seus containers e componentes.
6. **Spec da GUI atualizado** (`specs/2026-10-28-archlens-gui-design.md`).

## Fora do escopo

Acelerar o layout ou corrigir o estouro de pilha do panorama (ciclo 2 do P05). Editar a arquitetura pela árvore (P15).

## Critérios de aceite

- Abrir uma base das faixas pequena, média e grande não pede o panorama, e a GUI fica utilizável dentro do orçamento
  de `abrir` (1 s).
- O panorama continua a um clique.
- De qualquer nó da árvore se chega aos mesmos gráficos que o menu do nó no diagrama oferece.
- A árvore é navegável só pelo teclado e atende aos critérios de contraste e foco do P19.

## Decisões a fechar no brainstorm

- O que a tela inicial mostra no lugar do panorama, e se isso vale sempre, por tamanho da base ou por configuração.
- Como a árvore se organiza: por unidade de negócio, por camada ou com troca entre as duas; onde entram elementos sem
  grupo e os compartilhados entre unidades.
- O que um clique no nó faz (selecionar, abrir o gráfico principal) e onde ficam os demais gráficos.
- Se aceita escolher mais de um nó (duas unidades e a interseção).

## Obrigações do repositório

Mexe em `apps/gui/`: rodar `npm run gui:test` e `npm --prefix apps/gui run test:e2e`. O gesto `abrir` do benchmark
(`bench/navegador.mjs`) mede hoje o panorama como visão inicial: ajustar junto, medindo o panorama à parte.
archlens-ask: sem impacto esperado.

## Prompt de partida

> Leia `docs/superpowers/roadmap-produto/README.md` e `P20-arvore-da-arquitetura-e-tela-inicial.md`. Conduza o
> brainstorm das decisões com o dono, mostrando a GUI atual, antes de escrever o spec.
