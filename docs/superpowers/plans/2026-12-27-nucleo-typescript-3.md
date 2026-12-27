# Núcleo em TypeScript, plano 3: servidor da GUI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** renomear para `.ts` e dar tipos verificados aos 34 arquivos de `apps/gui/server`, sem mudar o que eles fazem. Com isso o P02 termina.

**Architecture:** quatro PRs para a `next`. O primeiro só renomeia e estende ao servidor o cache, a prova de mesmo JavaScript e a catraca. Os outros três
dão os tipos, das folhas para as rotas. O `tsc` da raiz verifica o núcleo e o servidor juntos; o front (`web/src`) continua no `tsconfig.json` da GUI.

**Tech Stack:** o do plano 2 (TypeScript 5.9.3 estrito, só verificação; Biome; `node:test`). Nenhuma dependência nova.

**Spec:** [2026-12-26](../specs/2026-12-26-nucleo-typescript-design.md), seção 3 e entrega 10. **Plano anterior:** [plano 2](2026-12-26-nucleo-typescript-2.md), PRs #65 a #75.

## Global Constraints

- **Valem as regras do [plano 2](2026-12-26-nucleo-typescript-2.md#global-constraints):** nenhuma mudança de comportamento, defeito revelado só se registra, `strict` inteiro, `any` só com
  motivo escrito, entrada externa como `unknown`, `(e as CodedError).code`, nenhum caso de teste a menos.
- **A GUI importa do núcleo só `scripts/lib/index.ts`,** tipos inclusive. Falta um tipo? Exporte-o lá com `export type`, por nome.
- **Testes continuam `.mjs`** (`*.test.mjs`, `e2e/`, `eval/`): mudam só os caminhos de import. `apps/gui/scripts/gen-prompt.mjs` também.
- **Fora do escopo:** os tipos escritos à mão no front (`web/src/api.ts`) e qualquer mudança em rota, mensagem ou formato de resposta.
- **Em todo PR:** `npm run ci`, `npm run gui:test`, o build da GUI (`npm --prefix apps/gui run build`), `npm --prefix apps/gui run test:e2e`, `npm --prefix apps/gui run prompt:check`, `npm run examples` e `npm run ask` sem
  alterar arquivo versionado, `forward-merge --check` verde, "archlens-ask: sem impacto" e revisão independente antes de abrir.

## Review Focus

- **Cache no Node 22:** `ts-cache.mjs` só guarda o que está em `scripts/`. Sem estendê-lo, cada abertura do servidor e de worker tira os tipos dos 34 arquivos de novo.
- **Teste que passa sem olhar nada:** `core-boundary.test.mjs` procura arquivos `.mjs` no servidor. Depois da renomeação ele tem de achar os `.ts`.
- **Benchmark com duas versões:** o CI mede também a base do PR, que tem `.mjs`. `bench/servidor.mjs` precisa achar as duas extensões.
- **Corpo de requisição e rascunho do plano** vêm do navegador: o tipo tem de admitir campo ausente ou de outro tipo até a rota conferir.
- **Resposta do LLM e do SDK:** argumento de ferramenta é `unknown` até a ferramenta validar.

## Tamanho

Erros do `tsc` estrito com os arquivos renomeados, medidos em 2026-12-27 sobre a `next` já com o #76: 1.239, dos quais 703 são parâmetro sem tipo (`TS7006`).
Renomeados e com os imports trocados, os 513 testes do servidor passam sem outra mudança.

| Tarefa | PR | Arquivos | Erros |
|---|---|---|---|
| 1 | 11: renomeação | os 34 | — |
| 2 | 12: bases e visões | `redact` `headers` `envfile` `units` `nesting` `navigation` `config` `bases` `bases-worker` `catalog` `views` `view-pool` `view-worker` `test-bases` | ~320 |
| 3 | 13: busca e leitura de repositório | `ask/*` (7), `plan/`: `netguard` `repo` `repo-worker` `edits` `draft` | ~410 |
| 4 | 14: planejamento, rotas e fechamento | `plan/`: `prompt` `tools` `preview` `agent` `apply-worker` `routes`; `app` `index`; `scripts/cli.ts` | ~510 |

---

### Task 1: Renomear o servidor (PR 11)

**Files:** os 34 `apps/gui/server/**/*.mjs` que não são teste, para `.ts`; quem os importa (`scripts/cli.ts`, `apps/gui/{e2e,eval}`, testes, `tests/bench-*.test.mjs`);
`scripts/ts-cache.mjs`, `scripts/same-js.mjs`, `bench/modulo.mjs`, `bench/servidor.mjs`, `tsconfig.json`, `biome.json`, `tests/core-boundary.test.mjs`,
`tests/typescript.test.mjs`, `CONTRIBUTING.md`, `AGENTS.md`

**Interfaces:** Produces: `apps/gui/server/**/*.ts`, cada um com `// @ts-nocheck` na primeira linha (depois do `#!`, em `index.ts`), e `tests/fixtures/servidor-sem-tipos.json`.

- [x] **Step 1: Renomear num commit só,** com `git mv` e a troca dos caminhos (`import`, `new URL`, documentação). Nada mais muda nele.
- [x] **Step 2: Cache.** Teste em `tests/`: com o Node 22, abrir o servidor grava no cache uma entrada para `apps/gui/server/app.ts`. Veja falhar; faça `ts-cache.mjs`
  aceitar também `apps/gui/server/`.
- [x] **Step 3: Benchmark.** `importarNucleo` ganha uma irmã para o servidor, que procura `.ts` e depois `.mjs`, com o mesmo erro quando não acha. Teste: uma raiz com cada extensão.
- [x] **Step 4: Testes de fronteira.** `core-boundary.test.mjs` lê os `.ts` do servidor. Prove: um import profundo num `.ts` reprova o lint; um worker sem `CORE_WORKER_ARGV` reprova o teste.
- [x] **Step 5: Catraca.** `tsconfig.json` inclui `apps/gui/server/**/*.ts`. O teste confere que a lista de arquivos com `@ts-nocheck` é a do arquivo JSON e que não há `.mjs`
  além dos testes. `same-js` passa a cobrir o servidor, comparando com o `.mjs` do mesmo nome quando o `.ts` não existe na referência.
- [x] **Step 6: Verificar.** O que vale em todo PR; `npm run same-js` com os 34 arquivos iguais, a menos dos caminhos trocados; tempo de abrir o servidor e um worker, no Node 22.18 e no 24,
  dentro de 25% da `next`.
- [x] **Step 7: Documentação, revisão independente e PR 11.**

### Task 2: Bases e visões (PR 12)

**Files:** os 14 da tabela; `scripts/lib/index.ts` (tipos)

**Interfaces:** Produces: `GuiConfig` e `loadConfig` em `config.ts`; `Registry` e `BaseContext` (o que `registry.get` devolve) em `bases.ts`; a resposta das visões em `views.ts`;
`ViewPool` em `view-pool.ts`; as mensagens de cada worker, num tipo que os dois lados usam.

- [x] **Step 1: Tipar** na ordem da tabela, tirando cada arquivo da lista. O JSON de configuração é `unknown` até `config.ts` conferir.
- [x] **Step 2: Conferir as formas** contra respostas reais: todas as rotas de leitura sobre as bases de `examples/`.
- [x] **Step 3: Verificar, revisão independente e PR 12.** `npm run same-js` sem diferença.

### Task 3: Busca e leitura de repositório (PR 13)

**Files:** os 12 da tabela

**Interfaces:** Consumes: `BaseContext`, `GuiConfig`. Produces: `Provider`, `Message` e `ToolCall` em `ask/providers.ts`; `Tool` em `ask/tools.ts`; `Draft` em `plan/draft.ts`; `Edit` em `plan/edits.ts`.

- [x] **Step 1: Tipar.** Argumento de ferramenta entra como `unknown`. Do SDK da Anthropic, só `import type`: ele continua carregado apenas quando é usado.
- [x] **Step 2: Conferir** que o `Draft` recebido do navegador admite campos ausentes até `draft.ts` e `edits.ts` conferirem.
- [x] **Step 3: Verificar, revisão independente e PR 13.** `npm run same-js` sem diferença.

### Task 4: Planejamento, rotas e fechamento (PR 14)

**Files:** os 8 do servidor na tabela; `scripts/cli.ts`; `tests/typescript.test.mjs`, `biome.json`, `CONTRIBUTING.md`, `AGENTS.md`, `docs/superpowers/roadmap.md`; Delete: `tests/fixtures/servidor-sem-tipos.json`

- [x] **Step 0 (feito no PR 13): `query` do núcleo** recebe só o que lê do conector (só tipos): `BaseContext.snapshot` não é um conector inteiro.
- [x] **Step 1: Tipar** `prompt`, `tools`, `preview`, `agent`, `apply-worker`, `routes`, `app` e `index`, nessa ordem.
- [x] **Step 2: CLI.** As interfaces `Gui*` escritas em `scripts/cli.ts` saem: a CLI usa os tipos do servidor, com `import type`. Os `import()` continuam dinâmicos.
- [x] **Step 3: Fechar a catraca.** As regras do núcleo (sem `@ts-nocheck`, `@ts-ignore`, `@ts-expect-error`, `biome-ignore-all` nem `.d.ts`; `any` como erro) passam a valer
  também no servidor, e a lista some. Prove com um caso de cada.
- [x] **Step 4: Instalação de verdade,** como na Tarefa 9 do plano 2, mais `archlens serve` da cópia instalada: a página abre e uma visão desenha, no Node 22.18.0.
- [x] **Step 5: Documentação, verificar, revisão independente e PR 14.** Roadmap: P02 concluído, conferindo cada critério de aceite do spec.
