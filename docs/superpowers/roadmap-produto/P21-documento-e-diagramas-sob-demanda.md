# P21 — Documento e diagramas sob demanda

**Linha:** v1 · **Tamanho:** P · **Depende de:** P02 (feito) · **Entra antes de:** P04 · **Desbloqueia:** relatório do P11 e
saídas derivadas do P16

**Situação:** feito em 2026-12-27 (PR #85) · [spec](../specs/2026-12-27-documento-e-diagramas-sob-demanda-design.md) ·
[plano](../plans/2026-12-27-documento-e-diagramas-sob-demanda.md) · [medição 4](../../desempenho/medicao-4.md)

## Objetivo

Gravar a base deixa de arrastar a geração do `ARCHITECTURE.md` e dos diagramas salvos. Os dois passam a ser saídas,
geradas quando alguém pede, e quem os abre sabe de que revisão da base eles saíram.

## Pedido do dono (2026-12-27)

O `ARCHITECTURE.md` é mais uma forma de extrair um relatório, com possibilidade de extração total, pela GUI e pela
skill, do que uma cópia obrigatória. No futuro, ele e as visões em HTML ficam ligados a uma sincronização secundária
(P16). A GUI não pode correr o risco de mostrar dado desatualizado.

## Evidência

- **Quem obriga hoje:** `applyAndDocument` (`scripts/lib/apply-flow.ts`) regenera o documento a cada gravação, na CLI e na
  GUI; o Aplicar da GUI também refaz os HTML (`rebuild`, em `apps/gui/server/plan/routes.ts`); `build` gera os dois;
  `check` falha se o documento faltar ou estiver atrasado.
- **Ninguém lê o conteúdo de volta.** O documento só serve de atalho para achar a pasta (`source:` no cabeçalho); as
  bases 1.x, que guardavam o modelo nele, são convertidas por `migrate`.
- **A GUI não lê os HTML salvos.** Ela desenha cada visão a partir da base em memória, com cache pela versão da base, e
  relê a base depois de aplicar. Sem os arquivos, nada muda no que ela mostra.
- **O atraso já existe fora da GUI:** `archlens apply` não refaz os HTML, só `build`. O documento traz `revision` e
  `updated` no cabeçalho; o HTML não traz nenhum dos dois.
- **Custo** ([medição 2](../../desempenho/medicao-2.md), base grande): em markdown, 160 s dos 310 s de aplicar pela GUI
  são o documento e a releitura, e 121 s os diagramas; em json, 95 s e 124 s de 223 s. O documento chega a 246 MB.

## Escopo

1. **Aplicar só grava a base,** na CLI e na GUI. `doc` e `build` continuam a gerar sob demanda.
2. **Opção por base** de manter o documento e os diagramas em dia, desligada por padrão.
3. **Origem visível:** o HTML salvo mostra a revisão e a data da base, como o documento.
4. **Aviso de atraso:** aplicar diz quais arquivos salvos ficaram para trás e como atualizá-los.
5. **`check`** só exige os arquivos nas bases que optaram por mantê-los.
6. **Textos:** as skills, `references/`, os guias e as telas do Aplicar deixam de tratar os dois como parte da gravação.

## Fora do escopo

Relatório com recorte e seções (P11). Atualização automática em segundo plano ou em outro destino (P16). Mudar o
conteúdo do documento.

## Critérios de aceite

- Aplicar sem a opção não cria nem altera o `ARCHITECTURE.md` nem `diagrams/`.
- Aplicar com arquivos salvos antigos avisa que ficaram para trás.
- Com a opção ligada, o resultado é o de hoje.
- Uma base com a opção continua legível pela 0.x, que não a apaga.
- A GUI mostra a mudança logo depois de aplicar, sem nenhum arquivo salvo.

## Decisões a fechar no brainstorm

- Onde guardar a opção e se ela vale para o documento e os diagramas juntos ou em separado.
- O que acontece com as bases atuais, que já têm os dois arquivos.
- O relatório de legibilidade que o Aplicar da GUI mostra hoje sai da geração dos diagramas: para onde ele vai.

## Obrigações do repositório

Mudança nas skills e em `references/`: `npm run ask` e `npm --prefix apps/gui run prompt`. Mudança no Aplicar da GUI:
`npm run gui:test` e e2e. archlens-ask: avaliar; ele não copia o documento.
