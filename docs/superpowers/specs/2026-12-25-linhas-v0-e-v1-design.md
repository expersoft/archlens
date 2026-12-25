# P00: linhas v0 e v1

**Data:** 2026-12-25 · **Brief:** [P00](../roadmap-produto/P00-linhas-v0-e-v1.md) · **Situação:** aprovado pelo dono em 2026-12-25

## Por que

A 1.0.0 é construída numa branch paralela, enquanto a `develop-v2` segue com a 0.x. Uma correção feita na 0.x não pode
se perder no caminho para a v1, nem depender de alguém lembrar dela.

## Decidido pelo dono

- 1.0.0 numa branch nova, paralela à `develop-v2` (2026-11-14).
- Só o dono usa a 0.x hoje, e ela **recebe apenas correções** (2026-12-25), sem novas exceções de funcionalidade.
- A correção chega à v1 por **um comando e uma trava no CI** (2026-12-25).

## Abordagens consideradas

| Caminho | A favor | Contra |
|---|---|---|
| A. Workflow que abre um PR a cada merge na `develop-v2` | não depende de ninguém | workflow, branch intermediária e disparo do CI à parte, para poucas correções |
| **B. Comando e trava no CI (escolhida)** | não depende de memória; poucas peças; testável localmente | alguém roda o comando; um PR da v1 pode esperar por ele |
| C. v1 na própria `develop-v2`, com a 0.x saindo da tag quando preciso | custo quase zero | muda a decisão de novembro e o release da 0.x |

A escolha B substitui o critério do brief "um commit em `develop-v2` gera sozinho um PR".

## O que muda

### 1. A branch

- A linha v1 se chama **`next`** e nasce da `develop-v2`, depois que este trabalho estiver mergeado nela.
- `develop-v2` mantém o nome. Renomear quebraria links e hábitos para uma linha que vai acabar.
- A primeira versão da `next` é a `1.0.0-alpha.0`.

### 2. O comando `npm run forward-merge`

Rodado num checkout limpo. Ele não envia nada nem abre PR: termina dizendo o que falta.

1. Busca `origin/develop-v2` e `origin/next`. Se a `next` já contém a `develop-v2`, diz isso e sai com 0.
2. Cria a branch `chore/forward-merge-<sha curto da develop-v2>` a partir de `origin/next` e faz o merge, sem squash.
3. Resolve os arquivos em que as linhas sempre divergem:

   | Arquivo | Regra |
   |---|---|
   | `package.json`, `package-lock.json` | merge de três vias em que **só a versão** é a da `next`; o resto da mudança entra |
   | `.claude-plugin/*.json` | regenerados por `sync-plugin` |
   | `portable/archlens-ask/REFERENCE.md` e o gabarito | regenerados por `npm run ask` |
   | `CHANGELOG.md` | fica o da `next`, mais as seções de versão da 0.x que ainda não estão nele, em ordem, e os links delas |

4. Se sobrar conflito em outro arquivo, para com código 1, lista os arquivos e deixa o merge aberto. Depois de
   resolver, `npm run forward-merge -- --continue` conclui. É aqui que se porta à mão a correção de um arquivo que a v1 partiu.
5. Sem conflito, cria o commit de merge, roda `npm run ci` e mostra os comandos de push e PR.

Ficar com o `package.json` ou o lockfile inteiro da `next` perderia uma atualização de dependência, inclusive de
segurança. Por isso a regra trata só a versão. O changelog da `next` só recebe seções **fechadas**; uma entrada em "Não
lançado" na 0.x chega no forward-merge seguinte ao release dela.

### 3. A trava

Job novo no `ci.yml`, **`Correções da 0.x incorporadas`**, em PR para `next` e em push na `next`:

- passa se a `develop-v2` atual está contida no commit testado **ou** na `next` atual;
- falha dizendo quantos commits faltam e qual comando rodar.

A segunda condição deixa um PR parado passar com um simples *re-run*, depois que o forward-merge entrar. O PR do
forward-merge passa pela primeira. Um *squash* por engano faz a trava continuar vermelha, porque o histórico não foi incorporado.

Vale para qualquer commit da `develop-v2`, também os de documentação: distinguir "correção" dos demais criaria uma brecha.

### 4. CI e pré-versões

- `ci.yml`: push também na `next`; a regressão de desempenho roda em PR para as duas linhas.
- `tag.yml`: push também na `next`, onde só versão **com** sufixo (`-alpha.N`, `-beta.N`) ganha tag e release, marcado
  como pré-lançamento. Na `main`, só versão **sem** sufixo. Sem isso, a segunda alpha é recusada por falta da tag da primeira.
- `release.yml`: o texto do PR deixa de mandar promover para a `main` quando é pré-versão.
- Instalar a pré-versão: `claude plugin marketplace add expersoft/archlens@next`. A `main` não é tocada.

### 5. Compatibilidade da base

Enquanto a 0.x existir, a v1 grava uma base que a 0.x lê. Assim dá para voltar atrás sem perder a base.

- Campo novo é opcional e fica em elemento, relação ou rodada do histórico. **Nunca no topo do `model.json`**: no
  ensaio, a 0.7.0 apagou de lá um campo que não conhecia ao gravar.
- Um job na `next`, em PR e push, aplica com a v1 um delta de teste numa cópia das fixtures `json` e `markdown`; em seguida a CLI da
  `develop-v2` valida essa base, aplica outro delta, e a v1 confere que nada do primeiro se perdeu.
- O PR da v1 que acrescenta um campo ao formato acrescenta-o também ao delta de teste.

### 6. Política, em `AGENTS.md`, `CONTRIBUTING.md` e `SECURITY.md`

- **0.x (`develop-v2`):** só correção de defeito e de segurança. **v1 (`next`):** todo o resto.
- A correção de um defeito que existe nas duas linhas nasce na 0.x e chega à v1 pelo merge, nunca o contrário. Defeito só da v1 se corrige na v1.
- Forward-merge entra com *merge commit*, nunca *squash* ou *rebase*.
- Na v1, enquanto a 0.x existir: renomear em commit separado, sem mudar o conteúdo; não reformatar em massa.

### 7. Fim da 0.x

A 0.x termina **no dia da 1.0.0**: a `next` entra na `main`, e a `develop-v2` para de receber mudanças. Se até lá houver outros
usuários, o prazo volta à discussão. A 1.0.0 sai quando as fases 1 a 3 do roadmap estiverem estáveis. As duas travas
(forward-merge e compatibilidade) saem do CI nesse dia.

## Fora do escopo

Código de produto, forward-merge automático e renomear a `develop-v2`. A ordem do P03 na fundação da v1 segue a do roadmap.

## Critérios de aceite

1. Num repositório de teste, uma correção e uma 0.7.1 na 0.x chegam à v1 em um comando: a versão segue `1.0.0-alpha.N`, a dependência
   atualizada na 0.x está no lockfile, e o changelog tem as seções das duas linhas. Os checks de derivados passam.
2. Um conflito em código para o comando com a lista de arquivos, e `--continue` conclui.
3. A trava falha com commit pendente, e passa no PR do forward-merge e no *re-run* de um PR parado. Falha depois de um *squash*.
4. A segunda alpha pode ser preparada, e nenhuma pré-versão é publicada a partir da `main`.
5. O job de compatibilidade falha com um campo novo no topo do modelo.
6. `AGENTS.md` diz o que cada linha recebe.

## Ordem

1. PR para a `develop-v2` com comando, trava, CI, pré-versões, política e testes.
2. Criar a `next` a partir da `develop-v2`.
3. Preparar a `1.0.0-alpha.0`, com PR para a `next`.
4. Forward-merge de ensaio com um commit real da `develop-v2`.

**Com o dono:** o merge dos PRs e a proteção das branches no GitHub, hoje desligada em `main` e `develop-v2`: exigir PR e o
CI nas três linhas e, na `next`, também a trava.

archlens-ask: sem impacto no conteúdo. GUI: sem impacto.
