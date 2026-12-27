# P04, ciclo 2: sem releituras — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** um apply lê a base uma vez, interpreta cada página uma vez e grava só as páginas que a mudança toca.

**Architecture:** `api.apply` deixa de ler a base: a conferência vai inteira para o `check` que o conector chama. O conector guarda cada página já
interpretada junto do texto dela. Por fim, as operações dizem quais páginas montar, e os demais arquivos só são gravados se o que o archlens escreveria
neles mudou. O gbrain passa a ler e a montar as páginas direto, sem converter a base inteira para o formato markdown no meio.

**Tech Stack:** o atual. Nenhuma dependência nova.

**Spec:** [2026-12-27](../specs/2026-12-27-store-assincrono-design.md), ciclo 2 (seções "Gravar", "Só o que as operações citam" e "Páginas já
interpretadas"). O ciclo 3 (GUI) tem plano próprio.

**De onde vem o tempo hoje** (markdown, 14 053 elementos): interpretar todas as páginas leva 2 s, três vezes por apply; montar todas, 1,2 s; ler o texto
de todas, 0,06 s. No gbrain, cada leitura interpreta tudo três vezes e monta tudo uma.

## Global Constraints

- Linha `next`, um PR, na branch `claude/peaceful-brahmagupta-0mrwxf`.
- **A saída da CLI não muda,** nem códigos e mensagens `E_*`. Um conflito continua listando juntos os objetos mudados e as possíveis duplicatas.
- **O layout das páginas não muda.** Numa base escrita pelo archlens, gravar só as páginas tocadas dá os mesmos bytes que montar todas. Se a lista de
  páginas tocadas e esta garantia discordarem, vale a garantia.
- **O texto decide se uma página mudou,** nunca data nem tamanho. Nada do que foi interpretado vai para o disco; vale enquanto o conector existir.
- `read` devolve objetos novos a cada chamada: alterar um retrato não muda a leitura seguinte.
- Continuam valendo: tudo ou nada; três recomeços; nenhum `await` dentro de um método de conector de arquivo ou git; a 0.x lê e preserva o que a v1 grava.
- Sem `@ts-nocheck`, `@ts-ignore`, `any` sem motivo nem regra de lint rebaixada; nenhum teste pulado ou apagado.
- Fora deste ciclo: worker por base, contexto da GUI sem conector, primeira carga em segundo plano, medição 5.

**Mudanças de comportamento, aprovadas no spec ou consequência dele:**

- Uma página formatada à mão só se normaliza quando o archlens a toca.
- Um texto escrito durante o apply numa página que ele não toca não causa mais conflito: a página nem é regravada.

## Review Focus

1. **Plano editado à mão que deixa a base inválida, em json:** hoje quem barra é a leitura prévia, que sai. Tem de continuar `E_MERGE_INVALID`, sem
   gravar. (Tarefa 1)
2. **Página trocada por outra de mesma data e tamanho:** a leitura seguinte traz a nova. (Tarefa 2)
3. **Quem altera um retrato lido** não pode estragar a página guardada nem a próxima gravação. (Tarefa 2)
4. **Renomear um elemento que outros citam** como alvo, grupo ou pai, sem que o plano cite esses outros: os links deles acompanham. (Tarefa 3)
5. **Página do gbrain com campos que o próprio gbrain carimbou, ou editada à mão:** continua legível, e um apply que não a toca não a põe no commit.
   (Tarefa 4)

## Arquivos

| Arquivo | Papel |
|---|---|
| `scripts/lib/api.ts` | `apply` sem leitura prévia nem posterior |
| `scripts/lib/store/contract.ts` | erros de conflito com a base que os viu; `fileConnector` com `ops` em `contents`, e gravação só do que muda |
| `scripts/lib/store/page-cache.ts` (novo) | páginas já interpretadas |
| `scripts/lib/store/touched.ts` (novo) | quais páginas umas operações tocam |
| `scripts/lib/store/{markdown,markdown-page,folder}.ts` | leitura com as páginas guardadas; montar só as pedidas |
| `scripts/lib/store/gbrain-layout.ts` | ler e montar o layout do gbrain direto, sem passar pelo vault |
| `scripts/lib/store/{gbrain-git,gbrain-mcp}.ts` | usam os dois acima |
| `tests/touched.test.mjs`, `tests/page-cache.test.mjs` (novos) | unidade e equivalência |

---

### Task 1: O apply não lê a base por fora

**Files:** Modify `scripts/lib/api.ts`, `scripts/lib/store/contract.ts`, `scripts/lib/store/{gbrain-git,gbrain-mcp}.ts`, `tests/memory-connector.mjs`,
`docs/escrever-um-conector.md` · Test: `tests/api.test.mjs`, `tests/contract-suite.mjs`

**Interfaces — Produces** (`contract.ts`):

- `conflictError(baseVersion: string | null, now: string | null)` — sem mudança na mensagem; o erro ganha `now`.
- `objectConflictError(conflicts, base?: MaybeEmpty | null)` — o erro ganha `base`, propriedade **não enumerável**, para não ir a log, resposta da GUI nem
  mensagem entre threads. Todo conector a informa.

- [ ] **Step 1: testes que falham**, em `tests/api.test.mjs`, com `memoryConnector`:
  - `apply não lê a base por fora do conector`: depois de `plan`, zere `store.calls`; `await apply(store, plan)`; `assert.deepEqual(store.calls, ['apply'])`.
  - `conflito: os nomes vêm da base que o conector viu, sem outra leitura`: outro conector renomeia o elemento do plano. `apply` rejeita com
    `E_STORE_CONFLICT`, a mensagem traz o nome novo entre aspas, como hoje, e `calls` é `['apply']`. Repita com `versioning: 'base'`: mensagem de versão.
  - `conflito e possível duplicata juntos aparecem na mesma mensagem`: compare com a mensagem inteira que o código de hoje produz (copie-a antes de mudar).
- [ ] **Step 2: teste em `contract-suite.mjs`**, que já deve passar, para todo conector: `um plano que deixaria a base inválida é recusado, e nada muda`. É
  um plano final cujas `ops` foram editadas para uma relação que aponta para um id que não existe: `E_MERGE_INVALID`, com a mesma versão e os mesmos
  arquivos.
- [ ] **Step 3: rode** `node --test tests/api.test.mjs tests/store-contract.test.mjs`. Expected: falham só os do Step 1.
- [ ] **Step 4: mude `apply`.** Saem `store.read()`, `applyOps` e as conferências antes do `store.apply`, e a leitura do `catch`.
  - Ficam antes: plano aberto, plano sem operações, `assertWrite` e a recusa de `putDoc` sem `objects`.
  - `check` vai em toda gravação, também com `baseVersion`; possíveis duplicatas só contam com `expect`, como hoje.
  - No `catch` com conflitos: se nenhum é duplicata, junte `parallelDuplicates(e.base, plan)`; os nomes saem de `e.base.raw`. Sem conflitos: `stale(e.now)`.
  - A rodada devolvida é `res.entry ?? plan.entry`.
- [ ] **Step 5: em `fileConnector`, a conferência antes da troca** compara primeiro: se o que foi lido é igual ao da primeira leitura, documentação das
  páginas a gravar inclusive, segue sem recalcular versão. Só o que mudou passa por `verify` e `verifyDocs`, e depois recomeça.
- [ ] **Step 6: guia:** `check` deixa de ser reforço. Um conector que não o chama grava uma base inválida; diga isso na seção "Gravar".
- [ ] **Step 7: rode** `npm test`. Expected: PASS. Commit `perf(store): o apply confere e grava com uma leitura só`.

### Task 2: Páginas já interpretadas

**Files:** Create `scripts/lib/store/page-cache.ts`, `tests/page-cache.test.mjs` · Modify `scripts/lib/store/{markdown,markdown-page,contract}.ts`

**Interfaces — Produces:**

```ts
// page-cache.ts
export interface PageCache {
  /** Quantas páginas foram interpretadas até agora; para os testes. */
  readonly parsed: number;
  /** A página, interpretada de novo só se `text` não é o da última vez. O resultado é compartilhado: não o altere. */
  page(rel: string, text: string): ParsedPage;
  /** Esquece as páginas que não estão em `rels`. */
  keep(rels: Set<string>): void;
}
export function pageCache(parse?: (text: string, rel: string) => ParsedPage): PageCache; // padrão: parsePage

// markdown.ts
readVault(dir, { anyFormat?, pages?: PageCache }); readVaultFiles(files, { anyFormat?, where?, pages?: PageCache });
markdownConnector(locator, describe, { pages = pageCache() }?: { pages?: PageCache });

// contract.ts, fileConnector
shared?: boolean // load() devolve objetos guardados: read e readIfChanged entregam uma cópia de `raw`
```

- [ ] **Step 1: testes que falham**, em `tests/page-cache.test.mjs`, sobre a base de exemplo com N páginas, com `markdownConnector(…, { pages })`:
  - `um apply interpreta cada página uma vez`: conector novo, `apply` de um nome, `parsed === N`.
  - `reler sem mudança não interpreta nada; com uma página mudada, só ela`: 0 e depois 1.
  - `página trocada por outra de mesma data e tamanho é percebida`: troque uma letra do nome, restaure a data com `utimesSync`; `read` traz o nome novo.
  - `alterar um retrato não estraga a página guardada`: mude `raw.model.elements[0].properties` e `.name` do retrato; a leitura seguinte tem a mesma versão
    de antes, e um apply que não cita esse elemento deixa a página dele idêntica.
  - `página que sumiu sai da memória, e uma quebrada não fica`: apague uma página e releia; recrie-a com o mesmo texto e releia: interpreta 1. Página com
    YAML inválido: `E_STORE_MD`; corrigida, lê.
- [ ] **Step 2: rode.** Expected: FAIL, `pageCache` não existe.
- [ ] **Step 3: implemente.** `keep` roda ao fim de cada leitura completa. Um erro ao interpretar não é guardado. `load` interno usa os objetos
  compartilhados, e só `read` e `readIfChanged` copiam: a cópia custa 50 ms na base grande. O json não usa `shared`: já lê objetos novos.
- [ ] **Step 4: rode** `npm test` e `npm --prefix apps/gui test`. Expected: PASS. Commit `perf(store): cada página é interpretada só quando seu texto muda`.

### Task 3: Só as páginas tocadas, em json e markdown

**Files:** Create `scripts/lib/store/touched.ts`, `tests/touched.test.mjs` · Modify `scripts/lib/store/{contract,markdown,folder}.ts`,
`tests/store-contract.test.mjs`

**Interfaces — Produces:**

```ts
// touched.ts, pura
/** Os elementos cuja página muda quando `ops` leva `before` a `after`. */
export function touchedPages(before: RawModel, after: RawModel, ops: StoreOp[]): Set<string>;

// markdown.ts: vaultFiles e vaultContents ganham `only?: Set<string>`; ausente, monta todas as páginas
// contract.ts, fileConnector
contents: (next: AppliedOps, cur: FolderBase<Ctx> | null, ops: StoreOp[]) => FileChanges;
```

**`touchedPages`:** *citado* é o elemento de `upsertElement`, `removeElement` e `putDoc`, e a origem, antiga e nova, de uma relação citada. *Rebatizado* é o
citado que surgiu, sumiu ou mudou de nome ou tipo. O resultado, olhando as duas bases, é: os citados; o pai antigo e o novo de quem trocou de pai ou foi
rebatizado; e quem tem um rebatizado como pai, grupo ou alvo de relação.

**O que não é página** (manifesto, visões, histórico, notas, arquivos do modelo json, pacote): `fileConnector` monta duas vezes,
`contents(applyOps(cur, []), cur, [])` e `contents(next, cur, ops)`, nesta ordem. Um arquivo que existe e tem o mesmo texto nas duas fica como está no disco,
com qualquer formatação. Sem base anterior, grava tudo.

- [ ] **Step 1: testes de `touchedPages`,** um por caso, com o conjunto exato esperado: mudar descrição (só ele); renomear (ele, pai, filhos, membros do
  grupo, origem de quem aponta para ele); trocar de pai; trocar de tipo; criar com pai; remover; criar, mudar a origem e remover relação; `putDoc`;
  `putView`, `putNote` e `appendHistory` (vazio).
- [ ] **Step 2: teste de equivalência,** `gravar só as páginas tocadas dá os mesmos bytes que montar todas`: 200 operações sorteadas com semente fixa sobre a
  base de exemplo, de todos os tipos de `OPS`, em applies de 1 a 5. Depois de cada um, os arquivos do disco são os de
  `vaultContents(dir, base lida, base lida)` sem `only`. Imprima a semente e o passo na falha. O teste fica abaixo de 20 s.
- [ ] **Step 3: testes em `store-contract.test.mjs`,** para json, json dividido e markdown: `arquivo não citado e formatado à mão fica idêntico`. Reformate à
  mão um arquivo do modelo (json dividido), uma página não citada (markdown), `views.json` e `changelog.json`; aplique um nome sem histórico; os quatro
  ficam byte a byte. Em seguida, cite a página: ela se normaliza.
- [ ] **Step 4: rode.** Expected: FAIL nos três.
- [ ] **Step 5: implemente.** As recusas de `vaultFiles` (`E_STORE_MD_ID`, `E_STORE_MD`, `E_STORE_MD_REL`) continuam olhando a base inteira, com ou sem
  `only`. Uma página antiga só sai se nenhum elemento a ocupa, mesmo que `only` não a inclua.
- [ ] **Step 6: ajuste os testes que dependem de a página não citada ser regravada.** Em `edição direta em outra página antes de montar os arquivos recusa`,
  a outra página passa a ser a do pai do renomeado, que é tocada sem ser citada; as asserções ficam. Acrescente
  `edição direta numa página que o plano não toca, antes de montar os arquivos, não atrapalha`: o apply grava, e o texto fica. Nos conectores de teste com
  `contents` próprio, passe `ops` adiante e rode a interrupção só quando `ops.length`.
- [ ] **Step 7: rode** `npm test`. Expected: PASS. Commit `perf(store): grava só o que a mudança toca, em json e markdown`.

### Task 4: gbrain sem passar pelo vault

**Files:** Modify `scripts/lib/store/{gbrain-layout,gbrain-git,gbrain-mcp,markdown,markdown-page}.ts` · Test: `tests/{gbrain-layout,gbrain-git,gbrain-mcp}.test.mjs`

**Interfaces — Consumes:** `PageCache`, `touchedPages`, `vaultFiles({ only })`. **Produces** (`gbrain-layout.ts`):

```ts
/** A base direto das páginas do gbrain, com o texto das notas e dos removidos como o vault os guarda. */
export function readGbrainFiles(files: FileMap, opts: { prefix: string; pages?: PageCache }): { base: VaultBase; kept: FileMap };
/** O que muda sob o prefixo quando `ops` leva `cur` a `next`: caminho → texto, null para apagar; e o que guardou de páginas removidas. */
export function gbrainChanges(cur: { files: FileMap; base: VaultBase | null; kept: FileMap }, next: AppliedOps, ops: StoreOp[],
  opts: { prefix: string; carry?: Carry }): { out: FileChanges; preserved: string[] };
/** O interpretador das páginas do gbrain: sem o selo do fim e sem os campos que o gbrain carimba. */
export const parseGbrainPage: (text: string, rel: string) => ParsedPage;
```

`toGbrainFiles` e `fromGbrainFiles` continuam, com o mesmo resultado, para `store convert`, `vault()` e a normalização do espelho MCP. `vault()` passa a
convertê-las só quando chamado. `gbrainChanges` substitui o cálculo que hoje existe em dobro: `changes` no git e `writesOf` no MCP. A regra das duas montagens
da Tarefa 3 vale aqui para manifesto, visões, histórico, notas e pacote: a página de uma visão é regravada se o conteúdo ou a `position` muda, e a do
histórico, se ele ou um nome que ele mostra muda.

- [ ] **Step 1: testes que falham:**
  - `gbrain-layout`: `readGbrainFiles lê o mesmo que passar pelo vault`: nas bases de exemplo e numa com campos carimbados, texto humano, notas e
    `notes/removidos/`, `raw`, `notes`, `docs` e as páginas são iguais aos de `readVaultFiles(fromGbrainFiles(files))`. As mesmas recusas também: YAML
    inválido e dois ids que só diferem em maiúsculas, com o mesmo código e a mesma mensagem.
  - `gbrain-layout`: a equivalência da Tarefa 3, Step 2, com `gbrainChanges` contra `toGbrainFiles` da base inteira.
  - `gbrain-git`: `reler não interpreta nada, e um apply interpreta cada página uma vez`, contando com `gbrainGitConnector(…, { pages })`.
  - `gbrain-git`: `o commit só traz as páginas tocadas`: com uma página e uma visão não citadas formatadas à mão e enviadas ao remoto, mude uma descrição;
    `git show --name-only` lista só a página do elemento e o histórico. Remova a primeira visão: entram as páginas das visões seguintes.
  - `gbrain-mcp`: `o pedido de gravação só traz as páginas tocadas`: os `slug` de `put_pages` são os do elemento e do histórico.
- [ ] **Step 2: rode os três arquivos.** Expected: FAIL.
- [ ] **Step 3: implemente.** `parseGbrainPage` interpreta o YAML uma vez: `parsePage` ganha `drop?: readonly string[]`, os campos a ignorar. A conferência
  de ids que hoje acontece ao remontar vira uma função de `markdown.ts`, chamada também por `readGbrainFiles`. Sem base anterior, ou com `carry`, monta
  todas as páginas.
- [ ] **Step 4: rode** `npm test`. Expected: PASS, sem mudar teste antigo; um que mude pede motivo no ledger. Commit
  `perf(store): gbrain lê e grava direto, só o que a mudança toca`.

### Task 5: Documentação, medida e verificação

- [ ] **Step 1: textos.** `references/knowledge-doc.md`, seção Conectores, e o trecho sobre o que é regravado (hoje perto da linha 184): uma gravação toca só
  o que cita e o que mostra um nome que mudou. Ajuste a frase "o resto é regravado" em `references/base.md` (duas vezes) e `docs/GUIA.md`: regravado quando
  o archlens toca a página. `docs/escrever-um-conector.md`: a garantia. `CHANGELOG.md`, `[Não lançado]` → "Mudado", para quem usa: aplicar e reler ficam
  mais rápidos em markdown e gbrain, os commits trazem só as páginas tocadas e a página formatada à mão fica como está.
- [ ] **Step 2: gerados.** `npm run ask`, `npm --prefix apps/gui run prompt`, `npm run cli-doc`. archlens-ask: o layout não muda; leia o diff do gabarito
  antes de escrever "sem impacto" no PR.
- [ ] **Step 3: medir** a base grande, antes (`2be5f9c`) e depois: ler, reler, planejar e aplicar em json e markdown; ler e aplicar em gbrain git na base
  média; memória do processo depois de ler em markdown. Vai para o PR, sem meta de tempo: a aceitação é a contagem das Tarefas 1, 2 e 4. Aplicar em json
  mais de 10% pior pede explicação antes do PR.
- [ ] **Step 4: verificação.** `npm run ci`, a suíte da raiz sem Chromium, `npm run gui:test`, build e e2e da GUI (`--trace off`),
  `node scripts/compat-v0.mjs --v0 <0.x>` e a saída da CLI comparada com a de `2be5f9c`. Rode em paralelo o que não disputa a máquina com uma medição.
- [ ] **Step 5: roadmap.** `docs/superpowers/roadmap.md` e `P04-store-assincrono.md` com o ciclo 2 implementado. Commit
  `docs(store): só o que a mudança toca é regravado`.

## Onde cada ponto do spec é coberto

| Spec | Tarefa |
|---|---|
| `check` no lugar da leitura extra; nomes do conflito sem outra leitura | 1 |
| Se nenhum texto mudou, segue; senão recomeça (já existe) | 1, Step 5 |
| Páginas já interpretadas: o texto decide, as que somem saem, nada no disco | 2 |
| `read` devolve objetos novos | 2 |
| Tabela "arquivos que um apply pode tocar": json e markdown | 3 |
| A mesma tabela: gbrain e o que é derivado (`position`, nomes no histórico) | 4 |
| Garantia dos mesmos bytes | 3 e 4 |
| Aceite "sem releituras" e "não citado fica idêntico" | 1, 2, 3 e 4 |
| Regra de tocar só o citado em `knowledge-doc.md` | 5 |
