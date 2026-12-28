# Instruções para agentes de codificação

## archlens-ask: atualize junto com o archlens

`portable/archlens-ask/` é um pacote de texto (instruções, regras, referência e exemplos) que reproduz a consulta do
archlens para assistentes sem execução de código (M365 Copilot, Claude Desktop). Ele é **derivado** do archlens
completo: as skills `archlens-plan`, `archlens-apply` e `archlens-query`, a CLI (`scripts/`), `references/`, os
formatos e o conector gbrain.

**Toda evolução ou correção do archlens inclui, no mesmo PR:**

1. **Avaliar o impacto no archlens-ask.** A mudança toca algo que ele copia: tipos de elemento ou relação, direção de
   suporte, travessia, derivação, granularidade, specs de visão, níveis C4, viewpoints, layout das páginas no gbrain,
   formato do `query --format md`, cores?
2. **Se tocar:**
   - rode `npm run ask` (regenera `portable/archlens-ask/REFERENCE.md` e `portable/archlens-ask/eval/gabarito/`);
   - atualize à mão `INSTRUCTIONS.md`, `RULES.md` e `EXAMPLES.md` onde o comportamento mudou;
   - se mudar o resultado ou o sentido de uma pergunta de validação, atualize `eval/perguntas.json`.
3. **Rode `npm run check-ask` antes de concluir** e resolva o que ele apontar (arquivos gerados desatualizados, termos
   de `references/views.md` ausentes, `INSTRUCTIONS.md` acima de 8000 caracteres).
4. **Se não tocar:** escreva "archlens-ask: sem impacto" na descrição do PR.

**Sentido único.** Nunca mude as três skills, a CLI, `references/` ou os formatos para acomodar o archlens-ask. Quem
manda é o archlens completo; o archlens-ask acompanha.

Detalhes: `portable/archlens-ask/README.md` e `docs/superpowers/specs/2026-10-25-archlens-ask-design.md`.

## GUI: avalie o impacto

`apps/gui/` é uma interface web que consome o núcleo (`embed`, `buildView`, `viewData`) e a base. Em mudanças de
`render.ts`, `render/`, `query*.ts`, `view-build.ts` ou `store/`:

1. **Avalie o impacto na GUI:** a ponte com o iframe (`embed`), a forma de `viewData` e do cartão do elemento, o catálogo
   e as ações de navegação.
2. **Rode `npm run gui:test`** antes de concluir e resolva o que ele apontar.
3. **Segurança do diagrama:** o diagrama roda num iframe sem origem e só conversa com a GUI pela ponte (`postMessage`);
   não volte a dar `allow-same-origin` ao iframe nem leia o iframe pelo host. O script do diagrama (`scripts/lib/render/client/`; mudou, rode `npm run client`) é liberado por
   hash na CSP do documento e na do servidor: nada de manipulador em atributo (`on*=`) nem de recurso externo no HTML
   gerado. Mudou o cliente do diagrama ou o servidor? Rode também `npm --prefix apps/gui run test:e2e`. O porquê está
   em `docs/modelo-de-ameacas.md`.
4. **Fronteira do núcleo:** o código de `apps/gui` importa de `scripts/` só as entradas públicas: o servidor, `scripts/lib/index.ts`; a tela
   (`web/`), só tipos, de `scripts/lib/browser.ts`. O lint recusa o resto (testes e `eval/` ficam de fora). Falta um nome? Exporte-o lá, por nome, e acrescente-o à lista de
   `tests/core-boundary.test.mjs`, que também recusa nome que a GUI deixou de usar.
5. **Worker que carrega o núcleo:** `execArgv: CORE_WORKER_ARGV` (de `scripts/lib/index.ts`), ou ele tira os tipos de tudo a cada abertura no Node 22.
6. **Prompts da GUI:** mudanças em `references/views.md` ou na skill `archlens-query` (busca em texto) e na `archlens-plan`, na
   `archlens-apply` ou em `references/` (planejamento) pedem `npm --prefix apps/gui run prompt` (o `gui:test` falha com
   prompt desatualizado).

## Duas linhas: 0.x e v1

- **`develop-v2` (0.x):** só correção de defeito e de segurança. **`next` (v1):** todo o resto. Crie a branch a partir da
  linha certa e abra o PR para ela.
- **A correção nasce na 0.x.** Um defeito que existe nas duas linhas é corrigido na `develop-v2` e chega à `next` por
  `npm run forward-merge`, nunca o contrário. Defeito que só existe na v1 se corrige na `next`.
- **Forward-merge entra com *merge commit*,** nunca *squash* nem *rebase*: a trava `Correções da 0.x incorporadas`
  confere o histórico, e o CI da `next` fica vermelho enquanto faltar um commit da `develop-v2`.
- **Na `next`, enquanto a 0.x existir:** renomeie em commit separado, sem mudar o conteúdo, para o git levar as
  correções ao arquivo novo; não reformate em massa.
- **Formato da base:** a 0.x tem de ler e preservar o que a v1 grava. Campo novo é opcional e fica em elemento, relação
  ou rodada do histórico, **nunca no topo do `model.json`** (a 0.x o apaga ao gravar). Acrescente-o também a
  `tests/fixtures/compat-v0/delta-v1.json`, que o job `Base compatível com a 0.x` usa.

## CLI: um arquivo por comando

- **Comando novo:** um arquivo em `scripts/lib/cli/commands/`, registrado no `index.ts` de lá e com a linha dele na ajuda (`scripts/lib/cli/help.ts`;
  depois, `npm run cli-doc`). `tests/cli-commands.test.mjs` cobra os dois.
- **Erro é exceção:** `fail(mensagem, código)` lança um `CliError`, e só o `scripts/cli.ts` encerra o processo (e o Ctrl+C do `serve`). Num `catch`, use `failFrom(e, código)`,
  que repassa o `CliError` com o código dele.

## CI: o que já é verificado sozinho

Todo PR passa pelo workflow `.github/workflows/ci.yml`. Ele roda o lint (`npm run lint`), os tipos do núcleo e do servidor da GUI (`npm run typecheck`), `check-plugin`, `check-ask`,
`check-schemas`, `check-client`, `check-cli-doc`, `check-docs` (links e comandos da documentação), `prompt:check`, `npm audit`, a suíte da raiz e a suíte e o build da GUI (Node 22.18, 24 e 26),
os testes que abrem o Chromium (incluindo o e2e da GUI) e os lançadores no Windows.

- **O CI confere se os derivados estão em dia; não decide se a mudança pede atualizar os textos.** Avaliar o impacto no
  archlens-ask e na GUI, e atualizar à mão `INSTRUCTIONS.md`, `RULES.md`, `EXAMPLES.md` e `eval/perguntas.json`,
  continua sendo trabalho de quem faz a mudança.
- **Antes de abrir o PR**, `npm run ci` roda localmente o lint, os checks de derivados e a suíte da raiz; em mudanças
  que tocam a GUI, rode também `npm run gui:test`.
- **Exemplos são documentação viva.** Testes de snapshot leem `tests/fixtures/`, nunca `examples/`. Quem edita um
  exemplo roda `npm run ask` (o gabarito do archlens-ask é gerado a partir dele).
- **Tipos no núcleo e no servidor da GUI.** Os dois são TypeScript rodado direto pelo Node, e todo arquivo deles é verificado: nada de `@ts-nocheck`,
  `@ts-ignore` ou `@ts-expect-error`, e `any` só com o motivo escrito (`biome-ignore`).
- **Lint como catraca.** As regras rebaixadas a aviso em `biome.json` são dívida conhecida; não rebaixe regra nova para
  fazer um PR passar.
