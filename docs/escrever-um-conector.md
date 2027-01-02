# Como escrever um conector

Um **conector** é o que liga o archlens ao lugar onde a base mora: arquivos json, páginas markdown, um gbrain. Este guia é para quem vai
escrever outro, por exemplo o de um banco de dados. O contrato está em [`scripts/lib/store/contract.ts`](../scripts/lib/store/contract.ts)
(tipo `Connector`). O menor conector que o cumpre está em [`tests/memory-connector.mjs`](../tests/memory-connector.mjs): os trechos abaixo são
dele, e um teste confere que ainda estão lá.

## O que o conector declara

| Campo | O que diz |
|---|---|
| `kind` | o nome do conector. Qualquer texto não vazio; a lista do `archlens.json` é outra coisa (veja [Ligar ao archlens](#ligar-ao-archlens)) |
| `writable` | `false` num conector só de leitura: `apply` rejeita sempre, até com uma lista vazia. É com `apply([])` que o archlens pede a mensagem de recusa antes de gravar |
| `locator` | onde a base está, como `resolveBase` a achou |
| `versioning` | `object`: cada objeto tem a sua versão, e dois planos que não se cruzam entram os dois. `base`: uma versão para tudo, e o segundo plano é recusado |
| `supportsDocs` | se guarda a documentação dos nós. Se não, recuse `putDoc` com `docsUnsupported()` |

## Os métodos

Só dois respondem na hora, sem ir ao store:

- `describe()`: o nome da base para as mensagens.
- `objectVersions(refs, snapshot)`: a versão de cada objeto **no retrato recebido**. Se o seu store tem versões próprias, traga-as no retrato quando
  o ler; nunca volte ao store aqui, ou versão e conteúdo viriam de momentos diferentes. Sem versões próprias, use `objectVersionsOf`.

Os outros devolvem promise:

| Método | Devolve |
|---|---|
| `read(opts?)` | a base inteira como `StoredSnapshot`, ou `null` se não existe. Objetos novos a cada chamada: quem altera um retrato não afeta outro |
| `readIfChanged(stamp)` | `{ changed: false }`, ou `{ changed: true, snapshot }`. Um banco responde sem trazer a base; quem precisa ler para saber usa `changedSince` |
| `readDoc(id)` | a documentação de um nó, ou `null` |
| `version()` | a versão da base, ou `null` |
| `history()` | as rodadas gravadas, da mais antiga à mais nova |
| `apply(ops, opts?)` | `{ version, preserved, entry }`, depois de gravar tudo |

**O retrato** se monta com `storedSnapshot({ raw, notes, docs })`, que calcula `version` e `stamp` do conteúdo lido, no primeiro uso: peça-os antes de alterar o retrato. A `version` depende só do
conteúdo, é igual em todos os conectores e vai para os planos: não invente outra. O `stamp` muda com qualquer coisa lida, inclusive um texto de nó, e
só serve para comparar duas leituras do mesmo conector.

**Um erro sempre rejeita a promise.** Nenhum método lança na chamada, nem por argumento errado. Escreva-os com `async`:

```js
  /** Every method that goes to the store is async: a failure rejects, it never throws on the call. */
  const io = (name, fn) => async (...args) => {
    calls.push(name);
    if (latency) await new Promise(done => setTimeout(done, latency));
    return fn(...args);
  };
```

Os erros saem de `storeError(código, mensagem)`, com um código da lista de [`errors.ts`](../scripts/lib/store/errors.ts).

## Gravar

`apply` recebe operações, não uma base nova. `applyOps(base, ops)` diz como a base fica; as dez operações estão em
[`references/knowledge-doc.md`](../references/knowledge-doc.md#conectores). O que ele garante:

1. **Tudo ou nada.** Numa recusa ou falha, o store fica como estava, sem sobras.
2. **Só sobre o que o plano leu.** `opts.expect` traz a versão de cada objeto que o plano leu ou grava; sem ele, `opts.baseVersion` traz a da base
   inteira. Se algo mudou, recuse com `objectConflictError(conflitos, base)` ou `conflictError(esperada, atual)` (`E_STORE_CONFLICT`): a mensagem para a
   pessoa tira daí os nomes e a versão, sem ler a base outra vez.
3. **`opts.check(base, next)`** é a conferência de quem chama: duplicatas criadas em paralelo, resultado inválido. Chame-a uma vez por tentativa,
   depois da sua e antes de gravar. Conflitos que ela devolver também são recusa. Ela é síncrona. **Não é opcional:** ninguém confere o resultado antes
   de você, e um conector que não a chama grava uma base inválida. Ela só lê a `base` que recebe, que pode ser a que o conector guarda: alterá-la
   estragaria a gravação e a leitura seguinte. O mesmo vale para a `base` que vai no erro de conflito.
4. **Só o que muda.** O que as operações não alteram fica como está no store. Se ele guarda algo derivado (o nome de um elemento na página de outro),
   regrave também onde isso aparece: o resultado é o mesmo de regravar tudo. `fileConnector` já compara os arquivos por você.

```js
  /** Throws when what the plan read (`expect`, or `baseVersion`) is no longer what is there. */
  const verify = (base, { expect, baseVersion = null }) => {
    if (expect) {
      const conflicts = checkExpect(objectVersions(Object.keys(expect), base), expect);
      if (conflicts.length) throw objectConflictError(conflicts, base);
    } else if (contentVersion(base) !== baseVersion) throw conflictError(baseVersion, contentVersion(base));
  };
```

### Conferir de novo, e recomeçar

Entre a conferência e a gravação, outra pessoa pode gravar. Conferir uma vez só não basta: a sua gravação, montada sobre a base antiga, apagaria a
dela. Por isso o conector confere de novo **no mesmo passo em que grava**. Se a base mudou:

- em algo que o plano leu: recuse;
- em outra coisa: **recomece** a partir da base nova. Depois de algumas vezes, desista com `E_STORE_CONFLICT`.

```js
      await during?.();
      // From here to the write nothing waits: what is checked is what gets written over.
      if (!careless && box.writes !== writes) {
        verify(box.cur, opts); // the plan crosses what was written meanwhile
        continue; // it does not: start over from the newer base, or this write would undo that one
      }
```

Num banco, "o mesmo passo" é a transação: conferir e gravar dentro dela, com isolamento que acuse a mudança paralela. Se a transação já lê e grava com
a base travada para outros, ninguém entra no meio e o recomeço não é preciso. Nos conectores de arquivo e de git, a regra é não ter `await` nenhum
dentro de um método.

O conector do PostgreSQL ([`apps/gui/server/database/connector.ts`](../apps/gui/server/database/connector.ts)) é o exemplo dessa segunda forma: trava a
linha da base, atualiza o que tinha lido, confere e grava, tudo na mesma transação.

### Uma linha por objeto

Um store que guarda cada objeto em separado não precisa comparar duas bases: `prepareWrite(base, ops, opts)`, de
[`prepare.ts`](../scripts/lib/store/prepare.ts), faz as conferências dos itens 1 a 3, aplica as operações e diz **só o que mudou**, objeto a objeto, com o
antes, o depois e a versão. Ao conector resta gravar essas linhas. Dois cuidados:

- **A sua cópia em memória sai das linhas,** não do resultado de `applyOps`: a ordem dos elementos pode ser outra, e quem gravou veria uma base
  diferente de quem leu.
- **O `stamp` pode ser seu,** se o store tem um número que muda a cada gravação. Inclua nele algo que identifique a gravação, e não só o número:
  um banco restaurado de um backup volta o número e o repete.

## Leitura parcial

Um store que sabe ler uma parte da base sem ler tudo declara `partial: { readSubgraph(query) }`. É opcional: quem precisa de um recorte chama
`readSubgraph(store, query)`, de [`snapshot.ts`](../scripts/lib/store/snapshot.ts), que usa `partial` se existir e senão lê a base e recorta. Nenhum
conector atual a tem.

## Ligar ao archlens

`openStore(locator, context)`, em [`store/index.ts`](../scripts/lib/store/index.ts), escolhe o conector pelo `store.kind` do `archlens.json`. Um
conector novo entra ali e em [`config.ts`](../scripts/lib/store/config.ts), que valida a configuração. Abrir é síncrono e sem rede: quem precisa de
conexão a abre na primeira operação.

**Um conector com dependência não entra ali:** o núcleo e o plugin não têm dependências. O do PostgreSQL mora em `apps/gui/server/database/`, com o driver
nas dependências da GUI, e é aberto pelo servidor a partir do `archlens-gui.json`. Ele usa do núcleo só o que `scripts/lib/index.ts` exporta.

O `context` é daquela abertura. Hoje tem só `env`, o ambiente que o git usa. Nada do conector deve vir de variável global.

Ainda sem código, cada um com o seu item no [roadmap](superpowers/roadmap.md):

- receber organização e credencial no `context`: P17;
- acompanhar mudanças desde uma versão, para réplicas: P16;
- conector por HTTP: P17. O servidor roda o `apply` do núcleo, porque `check` é uma função e não viaja pela rede.

## Testar

`contractSuite(nome, abrir)`, de [`tests/contract-suite.mjs`](../tests/contract-suite.mjs), registra os testes do contrato. É a mesma suíte dos conectores
json, markdown e gbrain git. Você só diz como abrir uma base nova com um conteúdo:

```js
const openMemory = options => async (base, { during } = {}) => {
  const store = memoryConnector(base, { ...options, during });
  return { store, reopen: () => store.reopen() };
};
```

- `reopen()`: outro conector sobre a mesma base, como outra pessoa teria.
- `during()`: precisa rodar dentro de cada `apply` de `store`, depois da leitura e antes da gravação. É por onde a suíte grava no meio do seu apply. Se
  o seu conector espera, use `await during?.()`. Se ele trava a base para gravar, ninguém entra no meio: chame `during()` logo antes do `apply`, quando o
  que o conector tem em memória já é velho.
- `files()`, se o store é feito de arquivos: tudo o que uma gravação que falha poderia deixar para trás.

Um conector só de leitura roda `readSuite(nome, abrir)`, a parte que lê.
