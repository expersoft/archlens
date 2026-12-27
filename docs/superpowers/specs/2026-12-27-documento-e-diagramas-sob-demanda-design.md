# P21: documento e diagramas sob demanda

- **Data:** 2026-12-27
- **Plano do roadmap:** [P21](../roadmap-produto/P21-documento-e-diagramas-sob-demanda.md) · **Linha:** v1 (`next`)
- **Tamanho:** pequeno a médio, um PR
- **Situação:** abordagem escolhida pelo dono em 2026-12-27; spec aprovado em 2026-12-27

## Por quê

Gravar a base hoje obriga a regenerar o `ARCHITECTURE.md` e, pela GUI, também os diagramas salvos. Nenhum dos dois é
lido de volta: a base é a fonte, e a GUI desenha a partir dela. Numa base markdown grande, eles tomam 281 dos 310 s de
aplicar pela GUI ([medição 2](../../desempenho/medicao-2.md)).

O dono quer o documento como uma extração, feita quando alguém precisa. Este plano separa gravar de extrair. O relatório
com recorte (P11) e a sincronização das saídas (P16) partem daqui.

## Metas

1. Aplicar só grava a base, na CLI e na GUI.
2. Quem quer os arquivos sempre em dia liga isso na base, e a CLI e a GUI obedecem do mesmo jeito.
3. Quem abre um arquivo salvo vê de que revisão ele saiu; quem aplica fica sabendo que ele ficou para trás.

**Fora:** recorte e seções (P11); geração em segundo plano ou em outro destino (P16); mudar o texto do documento; ligar a
opção pela tela da GUI.

**O que seria fracasso:** um arquivo velho passar por atual sem aviso; um Aplicar que grava a base e parece ter falhado;
a 0.x apagar a opção ao gravar.

## Abordagens

| | Prós | Contras |
|---|---|---|
| **A. Opção no `archlens.json`** (escolhida) | explícita, vale para o time, pode crescer para a lista de saídas do P16 | um campo novo |
| B. Pela existência do arquivo | nada a configurar | quem extrai uma vez volta a pagar em todo Aplicar |
| C. Sem opção | a mais simples | manter o documento em dia no repositório depende de lembrar |

## A opção

No topo do `archlens.json`, ao lado de `store`:

```json
{ "archlens": "2.0", "name": "Loja Online", "outputs": ["document", "diagrams"] }
```

- `outputs` lista o que cada gravação mantém em dia: `"document"` (`ARCHITECTURE.md`) e `"diagrams"`
  (`diagrams/architecture.html` e screenshots). Ausente ou `[]`: nada, que é o padrão.
- **É configuração da pasta, não conteúdo da arquitetura.** Fica com `store` e `layout`: não entra no modelo, na versão
  da base nem no histórico. Ligar ou desligar não invalida um plano em aberto.
- **Vale para todos os conectores** e é sempre lida do `archlens.json` local. No gbrain não vai para o `manifest.md`
  compartilhado: cada pasta clonada decide pelos seus arquivos.
- **Valor inválido** (não é lista, nome desconhecido): gravar recusa **antes** de escrever, com `E_STORE_CONFIG`, e
  `check` aponta. Ler, consultar e abrir na GUI continuam funcionando.
- **Como ligar:** editando o `archlens.json`. A skill archlens-apply faz a edição quando a pessoa pede.
- **`store convert` preserva a opção** em todos os sentidos. Hoje a ida ao gbrain e a volta reescrevem o arquivo só com
  formato, nome e `store`.

**Com a 0.x:** testado em 2026-12-27, a `develop-v2` preserva `outputs` ao aplicar em bases json e markdown, e continua
gerando o documento sempre. Ela lê o campo como parte do conteúdo, então um plano feito numa linha e aplicado na outra
pode ser recusado como feito sobre outra versão; basta refazê-lo. O `store convert` da 0.x para o gbrain leva o campo
para o `manifest.md` e o tira do arquivo local: a base volta ao padrão, sem perder dados. A v1 ignora o campo que vier
do `manifest.md`. O caso entra no job `Base compatível com a 0.x`, que hoje cobre os campos do delta e precisa passar a
cobrir o `archlens.json`.

## O que cada comando faz

| Comando | Documento | Diagramas |
|---|---|---|
| `apply`, `merge --apply`, `apply --receipts` (MCP) | só com `"document"` | só com `"diagrams"` |
| Aplicar da GUI | idem | idem |
| notas aceitas na GUI | só com `"document"` | não toca |
| `doc` | gera | não toca |
| `build` | gera | gera |
| `migrate` | gera, como hoje: o arquivo pode ser o que guardava o modelo 1.x | não toca |
| `store convert` | só com `"document"` | não toca |
| `init` | não gera | não gera |

- A recusa por documento alheio (`E_STORE_DOC_FOREIGN`) passa a valer só quando o comando vai escrever o documento.
  Aplicar sem `"document"` num repositório com um `ARCHITECTURE.md` de outra origem funciona.
- **Falha ao gerar depois de gravar** não desfaz nem esconde a gravação. A CLI diz que a base foi gravada, o que falhou e
  o comando para refazer, e sai com código 1. A GUI mostra o passo que falhou, como hoje.
- Com `"diagrams"`, um alerta de legibilidade é informação, não falha. Sem Chromium, o HTML é gerado sem a conferência
  visual, e a mensagem diz isso, como hoje.
- O commit sugerido pelo `apply` cita só o que ele escreveu.

## Aviso de arquivo para trás

Quando a base muda (o apply gravou uma rodada ou notas foram aceitas), todo arquivo salvo que existe e não foi
gerado naquela operação ficou para trás. Não é preciso comparar conteúdo. O `store convert` pode não mudar nada do que os
arquivos mostram; ele compara como o `check` e só avisa do que ficou diferente. Vale para o `ARCHITECTURE.md` **desta** base e
para `diagrams/architecture.html`; um documento alheio não é citado, e quem não tem arquivo salvo não vê aviso.

```
✓ architecture/ (revisão 12, rodada 2026-12-27-01): +1 ~0 −0
  ficaram para trás: ARCHITECTURE.md (revisão 11), architecture/diagrams/architecture.html (revisão 9)
  para atualizar: archlens build architecture
```

O comando sugerido é `archlens doc` quando só o documento ficou para trás e `archlens build` nos outros casos. Aceitar
notas não deixa os diagramas para trás, porque eles não mostram notas.

## Origem nos HTML

Toda página gerada de uma base salva (`build`, `deliver`, `render`) mostra no cabeçalho, junto da contagem de visões,
`revisão 12 · 2026-12-27`: os mesmos números do documento (rodadas do histórico e data da última). Base sem histórico
mostra `revisão 0`, sem data. Prévias mantêm o rótulo de prévia e não mostram revisão. O diagrama embutido na GUI não
muda.

A página leva ainda, numa `<meta>`, a revisão e um resumo criptográfico do que ela depende (modelo, visões, histórico e
documentação dos nós, sem as notas). É dado inerte: nada de script, atributo de evento ou recurso externo. Página
anterior a este plano não tem a marca e aparece como "revisão desconhecida".

## `check`

| | Opção ligada | Opção desligada |
|---|---|---|
| Documento | falta ou difere: falha, como hoje | existe e difere: avisa, não falha |
| Diagramas | falta, ou a marca não bate com a base: falha | existe e não bate: avisa, não falha |

- A comparação dos diagramas é pela marca, sem redesenhar e sem Chromium. Ela pega também a documentação de um nó
  editada direto no markdown, que não muda a revisão.
- `--json` mantém `ok`, `errors` e `stale` (agora: algum arquivo mantido pela base falhou) e ganha `behind`, a lista dos
  arquivos atrasados com caminho, revisão e se a base os mantém.
- **Muda para quem usa `check` no CI para garantir o documento:** é preciso ligar `"document"`. Vai para o `CHANGELOG` e
  para o guia, com a linha a acrescentar.

## GUI

- **Aplicar** mostra só os passos que vão acontecer: conferir e gravar; mais documento e diagramas se a base os mantém.
- **Aplicar deixa de exigir Chromium.** Hoje o botão fica desligado sem ele.
- **No fim,** se algo ficou para trás, a janela lista os arquivos com a revisão de cada um e mostra **Atualizar arquivos
  salvos**, ao lado de **Fechar**. A conversa registra o mesmo aviso com o mesmo botão, para quem fechou antes; o aviso
  depois de aceitar notas aparece ali.
- **Atualizar arquivos salvos** gera de novo só os que já existem, com os passos e a contagem de visões de hoje, e mostra
  no fim o relatório de legibilidade. Um arquivo que nunca foi gerado se cria pela CLI. Se falhar, a janela diz que a
  base continua gravada e deixa tentar de novo.
- O relatório de legibilidade sai do Aplicar comum, porque depende de gerar os diagramas.
- No servidor, a atualização é uma rota própria, com as mesmas proteções das rotas de gravação e um pedido por vez por
  base. O navegador não informa caminho nem nome de arquivo.
- A tela depois de aplicar não muda: a GUI relê a base e desenha dela.

## Skills e textos

- **archlens-apply:** aplicar, conferir o aviso e **perguntar** se a pessoa quer atualizar os arquivos salvos ou gerar o
  documento e os diagramas. Gerar deixa de ser passo obrigatório; as notas continuam. Entra a tarefa "manter em dia"
  (`outputs`). Quando gera, continua lendo o relatório de legibilidade.
- Acertam o texto: archlens-plan, `references/base.md`, `knowledge-doc.md`, `merge.md`, `docs/GUIA.md`, `docs/GUI.md`,
  README, ajuda da CLI (`docs/cli.md`) e `CHANGELOG`.
- Depois: `npm run ask` e `npm --prefix apps/gui run prompt`. O archlens-ask não copia gravação nem documento; o esperado
  é "sem impacto", a confirmar com `check-ask`.

## Exemplos do repositório

Os quatro exemplos ligam `"document"`: o arquivo está versionado e o CI o confere. Os HTML são regenerados uma vez, para
ganhar a origem, e seguem sem `"diagrams"`.

## Testes de aceite

1. Aplicar sem a opção, na CLI e na GUI: nenhum arquivo fora da base é criado ou alterado, inclusive com um
   `ARCHITECTURE.md` alheio ao lado.
2. Com cada valor da opção e com os dois: só os arquivos pedidos mudam, iguais aos de `doc` e `build`.
3. Aplicar com arquivos antigos: o aviso cita os que existem, a revisão certa e o comando certo; um HTML sem marca
   aparece como revisão desconhecida.
4. Geração que falha depois de gravar: a base fica gravada e a mensagem diz isso, na CLI e na GUI.
5. Opção inválida: gravar recusa sem tocar em nada; consultar e abrir funcionam.
6. `check`: as quatro combinações da tabela, e a documentação de um nó editada direto.
7. `store convert` json ↔ markdown ↔ gbrain mantém a opção; ligá-la não muda a versão da base nem recusa plano em aberto.
8. A 0.x grava numa base json e numa markdown com a opção, e a opção continua lá.
9. e2e da GUI: aplicar mostra o dado novo sem arquivo salvo; **Atualizar arquivos salvos** os deixa em dia; aplicar
   funciona sem Chromium.
10. O e2e do diagrama continua passando com a `<meta>` nova e a CSP atual.

Fecha com a medição da base grande repetida: o alvo é Aplicar perto do que hoje é só conferir e gravar (28 s em
markdown, 3,4 s em json).

## Decisões minhas, para conferir na leitura

- A opção é configuração local da pasta, fora da versão da base e fora do gbrain compartilhado.
- Sem a opção, `check` avisa e não falha.
- `migrate` continua gerando o documento.
- O botão da GUI atualiza só arquivos que já existem.
- Os exemplos ligam só `"document"`.
