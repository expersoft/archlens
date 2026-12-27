# P04: contrato de conector assíncrono, sem releituras da base

- **Data:** 2026-12-27
- **Plano do roadmap:** [P04](../roadmap-produto/P04-store-assincrono.md) · **Linha:** v1 (`next`)
- **Tamanho:** grande, em três ciclos, um PR por ciclo
- **Situação:** recorte escolhido pelo dono em 2026-12-27; spec aprovado em 2026-12-27

## Por quê

O contrato do store é síncrono: um banco (P12), um conector por HTTP (P17) ou uma réplica (P16) não cabem nele. E a base
inteira é relida várias vezes numa mesma operação, o que em markdown custa segundos por vez.

Este plano abre o caminho para os três e tira as releituras. O ganho no uso de hoje é secundário e aparece nas bases
markdown e gbrain grandes.

## Metas

1. Um conector de rede ou banco implementa o contrato sem truques, com as garantias atuais: tudo ou nada, versão otimista por
   objeto, erros `E_STORE_*`.
2. Uma operação lê a base uma vez. A única leitura a mais é a conferência que antecede a troca dos arquivos, e só outra
   gravação no meio dela obriga a recomeçar.
3. Aplicar altera só o que as operações citam e o que é derivado disso. O teste de contrato confere.
4. O servidor da GUI atende enquanto uma base é lida, planejada ou gravada, inclusive na primeira carga.
5. O teste de contrato é a régua de um conector novo, com um guia que o acompanha.

**Fora:** conectores novos; mudar o formato 2.0 ou o layout das páginas; a meta de 2 s para gravar em markdown; implementar
leitura parcial em algum conector; organização e credencial de verdade (P06, P12, P17); trocar o `spawnSync` do git.

**O que seria fracasso:** gravar pela metade; aceitar um plano feito sobre uma base que mudou; mostrar uma cópia em memória
que já não é a dos arquivos; mudar a saída da CLI.

## Abordagens

**Até onde ir** (escolha do dono)

| | Prós | Contras |
|---|---|---|
| 1. Só o contrato novo | menor | releituras e travamentos da GUI ficam |
| **2. Contrato novo, sem releituras** (escolhida) | cabe num plano; regras do planejamento não mudam | ainda lê a base inteira uma vez |
| 3. Ler só o que a edição toca | melhor caso para bancos | refaz a busca de duplicatas e a validação; em arquivos exige um índice. Fica para o P12 |

**Forma do contrato** (escolha minha)

| | Prós | Contras |
|---|---|---|
| **A. Um contrato, assíncrono** (escolhida) | um caminho só no núcleo e um teste só | `await` se espalha pela CLI e pela GUI |
| B. Dois contratos com adaptador | menos mudança agora | todo chamador precisa saber com qual está falando |

Para o `await` não chegar ao que é só cálculo, o núcleo separa as duas coisas: funções puras, síncronas, sobre um retrato já
lido, e funções finas que leem e chamam as puras.

## Contrato v3

```ts
interface Connector {
  kind; writable; locator; versioning; supportsDocs;       // como hoje
  describe(): string;                                       // síncrono, sem E/S
  objectVersions(refs, snapshot): Map<string, string|null>; // síncrono, sem E/S

  read(opts?): Promise<StoredSnapshot | null>;
  readIfChanged(stamp: string | null): Promise<{ changed: false } | { changed: true; snapshot: StoredSnapshot | null }>;
  readDoc(id): Promise<string | null>;
  version(): Promise<string | null>;
  history(): Promise<RawChangelogEntry[]>;
  apply(ops, opts?): Promise<ApplyResult | Issued>;

  partial?: { readSubgraph(query): Promise<{ raw: RawModel }> };
}
```

- **`StoredSnapshot`** é o retrato de hoje (`raw`, `notes`, `docs`) mais `version` e `stamp`, todos da mesma leitura.
  - `version` continua sendo `contentVersion`, igual entre conectores. Planos e a 0.x dependem dela, então não muda.
  - `stamp` é um selo opaco de tudo o que a leitura trouxe, inclusive a documentação dos nós e as revisões do gbrain MCP,
    que não entram em `version`. Só vale para comparar leituras do mesmo conector.
- **`objectVersions` responde sobre o retrato recebido**, que passa a ser obrigatório. O gbrain MCP, que hoje busca as
  revisões das páginas em outro arquivo, passa a trazê-las no retrato. Assim, versão de objeto e conteúdo também não
  podem vir de momentos diferentes.
- **`read` devolve objetos novos a cada chamada.** Quem altera um retrato não afeta outro.
- **`readIfChanged`** compara o selo, não a versão: senão, um texto editado no Obsidian passaria por "nada mudou" e a GUI
  planejaria sobre documentação velha. Serve à GUI agora e às réplicas depois. Conectores de arquivo leem e comparam; um banco responde
  sem trazer a base.
- **`partial` é a declaração e a implementação da leitura parcial.** Nenhum conector atual a tem. Quem precisa de um
  recorte usa uma função do núcleo, que chama `partial` se existir e senão lê a base e recorta (`subgraphOf`, como hoje).
- **Um erro sempre rejeita a promise**, nunca é lançado de forma síncrona. Códigos e mensagens não mudam.
- **`checkConnector` deixa de recusar `kind` desconhecido.** A lista fechada continua valendo para o `archlens.json`.

### Gravar

```ts
interface ApplyOptions {
  expect?; baseVersion?; plan?; readCheck?;                                // como hoje
  check?(base: Snapshot | null, next: AppliedOps): (ObjectConflict | DuplicateConflict)[]; // substitui recheck
}
```

Hoje `api.apply` lê a base, confere e valida; o conector lê de novo e confere; e lê uma terceira vez antes da troca. Passa a
ser assim:

1. O conector lê a base e confere `expect` ou `baseVersion`.
2. Aplica as operações em memória e chama `check(base, next)`: possíveis duplicatas criadas em paralelo voltam como
   conflitos, e um resultado inválido lança `E_MERGE_INVALID`.
3. Prepara os arquivos temporários e **lê de novo os arquivos**. Se nenhum texto mudou, segue. Se mudou, **volta ao passo 1**
   com o conteúdo novo: confere tudo outra vez, recusa se houver conflito e senão monta os arquivos a partir dele. Depois
   de três recomeços, recusa com `E_STORE_CONFLICT`.
4. Troca os arquivos.

- `check` é síncrona. Entre a conferência do passo 3 e o fim da troca não há `await`, para nada do mesmo processo se
  intrometer. A janela entre dois processos continua a de hoje, do tamanho da troca dos arquivos.
- No gbrain git, a conferência final é o próprio push, com as novas tentativas de hoje; cada tentativa refaz `check`.
- Em conflito, os nomes da mensagem vêm da base que `check` ou a conferência viu, sem outra leitura.
- Um texto escrito por alguém enquanto o apply corria é preservado, porque a página é montada de novo sobre ele. Se o
  próprio plano altera esse texto, é conflito, como hoje.

**Isto corrige um defeito que existe hoje, nas duas linhas.** Em markdown, se outro processo grava objetos diferentes
enquanto um apply corre, a conferência passa e os arquivos montados com a base antiga vão por cima: a edição e a rodada do
histórico do outro somem sem aviso. Reproduzi isso na `next` e na 0.x em 2026-12-27. Pela regra das duas linhas, a correção
nasce na `develop-v2`, com o recomeço do passo 3, e chega aqui por forward-merge; se não for feita lá, entra no ciclo 1. O
gbrain git não tem o problema: monta tudo de novo a cada tentativa.

### Só o que as operações citam

O conteúdo dos objetos não citados não muda, em nenhum conector, e os arquivos deles não são regravados. O json continua com
`versioning: 'base'` (uma versão para a base inteira) e continua recusando planos feitos sobre outra versão.

| Conector | Arquivos que um apply pode tocar |
|---|---|
| json | os que guardam algo citado. Com `model/` dividido, um arquivo cujo conteúdo não muda fica como está, mesmo com outra formatação |
| markdown e gbrain | a página do elemento citado; a do elemento de onde sai uma relação citada; as do pai antigo e do novo; e as que mostram o nome ou o tipo de um elemento criado, renomeado, removido ou que mudou de tipo |
| gbrain | além das acima, o que é derivado: as páginas de visão cuja `position` muda ao remover outra, e o histórico, que mostra nome e tipo de elementos |
| todos | manifesto, visões, notas e histórico só quando citados, salvo o derivado acima; arquivos gerados pelo layout (pacote do gbrain, configuração do markdownlint) quando seu conteúdo muda |

**Mudança de comportamento:** hoje, aplicar qualquer coisa reescreve também as páginas que alguém formatou à mão, e isso
refaz links derivados que estivessem errados nelas. Passa a refazer só as páginas tocadas. Os commits ficam menores; uma
página alterada à mão se normaliza na próxima vez que o archlens a tocar.

**Garantia:** numa base escrita pelo archlens, gravar só as páginas tocadas produz os mesmos bytes que montar todas. Um teste
compara os dois caminhos em sequências variadas de operações. Se a lista acima e esta garantia discordarem, vale a garantia:
a página que faltou é derivada e entra na lista.

### Páginas já interpretadas

Em markdown e gbrain, a instância do conector guarda cada página já interpretada, junto do texto de onde saiu. A leitura
seguinte lê o texto de todos os arquivos e só interpreta os que mudaram.

- **O texto decide, nunca a data do arquivo.** Uma cópia velha não pode passar por atual.
- Páginas que sumiram saem da memória na leitura seguinte.
- Vale enquanto a instância existir. Nada vai para o disco.

### Abrir um conector

`openStore(locator, context?)` continua síncrona e sem rede: quem precisa de conexão a abre na primeira operação. O
`context` é daquela abertura e nunca de variável global. Neste plano ele tem só `env`, o ambiente que o git usa (padrão:
`process.env`). Organização e credencial entram nele com o P12 e o P17.

### gbrain em modo MCP

Cabe no contrato para ler e continua um fluxo à parte para gravar: `apply` devolve o pedido para o agente (`Issued`), e
recibos, retomada e desfazer seguem em `remote`, que só mexe em arquivos locais e fica síncrono. Comandos e protocolo não
mudam.

### Conectores de arquivo por dentro

Continuam usando chamadas síncronas de arquivo e de git dentro dos métodos assíncronos. O que pesa é interpretar as
páginas, e a [medição 2](../../desempenho/medicao-2.md) mostrou que `stat` assíncrono em milhares de arquivos ocupa a
thread dez vezes mais. Quem não pode esperar os chama fora da thread principal, como a GUI.

## Previsto, sem código agora

Cada item entra depois como campo ou capacidade opcional, sem mudar os conectores existentes:

| Uso | Como entra |
|---|---|
| Fluxo de mudanças desde uma versão (P16) | capacidade opcional, como `partial` |
| Conector somente leitura (P16) | já existe: `writable: false` e `apply` que recusa; a base antiga em `.md` é assim |
| Conexões a fechar (P12) | `close` opcional |
| Organização e credencial (P12, P17) | campos do `context` |
| Conector por HTTP (P17) | o servidor roda o `apply` do núcleo, com o `check` dele; uma função não viaja pela rede |

## Núcleo e CLI

- `plan`, `finalize`, `preview`, `show` e `query` ganham a forma pura, sobre um retrato, e mantêm a que lê do conector, agora
  assíncrona. A CLI usa a segunda; a GUI, a primeira.
- `buildDiagrams` recebe a documentação de quem já leu a base, em vez de ler outra vez.
- `store convert`, `migrate`, `apply` e os demais comandos passam a usar `await`. **A saída da CLI não muda**: textos,
  ordem e códigos de saída.
- Tudo o que a GUI passar a usar entra por nome em `scripts/lib/index.ts`.

## GUI

### Um worker por base

Dois workers de hoje, o que lê e o que aplica, viram um só por base, que vive enquanto a base é usada. Ele guarda o conector, com
as páginas já interpretadas, e o retrato atual. A thread que atende recebe dele o modelo e nunca toca no conector.

| Trabalho | O que faz |
|---|---|
| atualizar | `readIfChanged`; se mudou, manda o retrato novo |
| documentação | o texto atual de um nó |
| planejar | validar o rascunho, refazer o plano, montar a prévia e o relatório, conferir um delta |
| aplicar | atualizar, refazer o plano, comparar com o confirmado, gravar e reler, num trabalho só |
| notas e documento | gravar as notas; regenerar o `ARCHITECTURE.md` |

- **Um trabalho por vez, na ordem de chegada.** Substitui a fila de hoje (`inTurn`): nada lê a base entre a conferência e a
  gravação.
- **O plano é feito sobre o retrato em memória**, o mesmo que a pessoa vê, sem reler a base a cada passo. Hoje ele relê.
  Uma mudança feita por fora aparece no plano quando a GUI a percebe (5 s; gbrain git, 30 s). Aplicar sempre relê antes e
  recusa se o plano mudou, como hoje.
- **A thread que atende não tem como ler a base:** o que o contexto das rotas chama de `store` passa a ser só a descrição
  (tipo, local, se guarda documentação), sem os métodos de E/S. O verificador de tipos garante.
- Desenhar visões continua no conjunto de workers próprio, e o worker do repositório anexado também fica: os dois são cálculo
  pesado, não espera.
- **Se o worker cair,** o trabalho em curso falha com a mensagem de hoje e o próximo abre outro. Se caiu gravando, a
  mensagem não afirma que nada foi gravado, e a base é relida.
- **Ao fechar o servidor,** uma gravação em curso termina antes.
- **Sem uso por 10 minutos,** o worker fecha para devolver memória e reabre quando preciso. A conferência periódica dos
  arquivos fica na thread que atende e só o chama quando algo mudou. No gbrain git, a leitura a cada 30 s o mantém aberto.

**Ajustes de 2026-12-27,** depois de analisar o uso por várias pessoas e por conector:

- O que o worker mais alivia é o planejamento (0,7 a 0,9 s na base grande, em qualquer conector), não a leitura. Ele não resolve concorrência: quem garante
  que uma gravação não apaga outra é a conferência de versão do conector.
- Há um limite de workers abertos no servidor e de bases carregando ao mesmo tempo.
- Os trabalhos se dividem entre os que usam o conector e os que só calculam sobre o retrato. Num banco (P12), a espera da rede não trava a thread, e um
  conector por worker impediria um pool de conexões único: lá o conector pode ficar na thread que atende, e o cálculo, nos workers.

### Primeira carga em segundo plano

- O servidor abre a porta e responde logo; as bases carregam em paralelo.
- `/api/bases` diz quais ainda estão carregando. A tela mostra "Carregando a base…" e segue sozinha quando termina.
- Um pedido sobre uma base que carrega espera por ela, em vez de falhar. Uma base com erro não atrasa as outras.
- `archlens serve` escreve o endereço logo. Se a base pedida (ou todas as da configuração) não abrir, sai com o mesmo erro e o
  código 1, como hoje, só que depois de abrir a porta.

## O que se espera ganhar

Medido agora, com a base grande sintética (14 053 elementos) já lida, nesta máquina:

| | json | markdown |
|---|---|---|
| Ler a base | 0,04 s | 1,8 s |
| Planejar uma edição, com a base em memória | 0,7 s | 0,9 s |
| Montar todas as páginas para achar as que mudaram | — | 1,0 s |
| Copiar o retrato entre threads | 0,02 s | 0,04 s |

Aplicar em markdown pela GUI leva 22,1 s ([medição 4](../../desempenho/medicao-4.md)). Estimo algo perto de 5 s, não
medido. Planejar continua custando perto de 1 s por passada, mas fora da thread que atende. Em json o ganho é pequeno.

**A aceitação é por contagem, não por tempo** (abaixo). O terceiro ciclo termina com uma medição 5, no mesmo formato, para
registrar o ganho e a memória do servidor.

## Ciclos

1. **Contrato.** Contrato v3, todos os conectores, funções puras do núcleo, CLI e GUI com `await`, teste de contrato com o
   conector em memória, guia. Sem mudança de comportamento,
   fora a correção da gravação simultânea.
2. **Sem releituras.** `check` no lugar da leitura extra, páginas já interpretadas, só as páginas tocadas.
3. **GUI.** Worker por base, contexto sem conector, primeira carga em segundo plano, medição 5.

Cada ciclo deixa a `next` utilizável sozinho.

## Testes de aceite

**Contrato** (`tests/store-contract.test.mjs`), igual para json, json dividido, markdown, gbrain git e um conector em memória
com latência artificial e versão por objeto, que só existe nos testes. O gbrain MCP e a base antiga passam na parte de leitura; as recusas deles
ao gravar têm teste próprio.

- Todo método de E/S devolve promise, inclusive ao falhar.
- `version` é a do conteúdo devolvido; `readIfChanged` com o selo atual diz que não mudou, e com uma edição só na
  documentação de um nó diz que mudou.
- Dois planos que se cruzam, aplicados ao mesmo tempo: um grava, o outro recebe `E_STORE_CONFLICT`, e a base é a de quem
  gravou, inteira.
- Dois planos que **não** se cruzam, com o segundo gravado no meio do primeiro: em conector por objeto, as duas edições e as
  duas rodadas ficam; em conector por base, o primeiro é recusado.
- Aplicar não muda o conteúdo de objeto não citado, comparado pelo hash de cada objeto (`objectVersionsOf`), qualquer que
  seja o `versioning`. Onde há arquivos, uma página ou arquivo não citado e formatado à mão fica
  idêntico, byte a byte.
- Alterar um retrato devolvido não afeta a leitura seguinte.
- Falha no meio da preparação não deixa arquivo alterado nem temporário.

**Sem releituras**, contando chamadas:

- Um apply em markdown sem outra gravação no meio interpreta cada página uma vez; reler sem mudança interpreta zero; com uma página mudada, uma.
- Uma página trocada por outra de mesma data e tamanho é percebida.
- Gravar só as páginas tocadas dá os mesmos bytes que montar todas.

**GUI:**

- Com um conector que leva 2 s para responder, `/api/bases` e as rotas de outra base respondem em menos de 200 ms durante a
  carga, um plano e uma gravação.
- Refazer o plano não chama o conector.
- Base que muda entre a confirmação e o Aplicar: 409 com o plano novo, como hoje.
- Worker que cai planejando e gravando; servidor fechado no meio de uma gravação.
- A tela de carregamento e a base que falha ao carregar.

**Sem regressão:** saída da CLI idêntica nos exemplos; `Base compatível com a 0.x`; suítes da raiz, da GUI e e2e.

## Documentação

- **Guia novo:** `docs/escrever-um-conector.md`, com o contrato, as garantias e como rodar o teste de contrato contra um
  conector novo.
- `references/knowledge-doc.md`, seção Conectores: contrato novo e a regra de tocar só o citado.
- `docs/GUI.md`: carga em segundo plano.
- archlens-ask: sem impacto, porque o layout das páginas não muda. Mudar `references/` pede `npm run ask` e o prompt da GUI.

## Fica para quem constrói

Nomes das funções puras e das mensagens entre a thread e o worker; como as rotas esperam a primeira carga; como o teste injeta
o conector lento no worker; como achar as páginas tocadas, desde que o teste de equivalência passe; onde dividir
`contract.ts` se ele crescer.
