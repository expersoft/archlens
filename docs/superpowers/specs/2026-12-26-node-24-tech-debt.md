# Débito técnico: exigir o Node 24 e apagar o cache próprio

- **Data:** 2026-12-26
- **Linha:** v1 (`next`)
- **Status:** registrado; migração decidida pelo dono para o futuro, sem data
- **Escopo:** `scripts/ts-cache.mjs` e a versão mínima do Node

## O débito

O núcleo é TypeScript que o Node roda direto, sem compilar. O Node 24 e os mais novos guardam em disco o código já sem os
tipos. O 22 e o 23 guardam só o bytecode e tiram os tipos de novo, de todo o núcleo, a cada processo: cada comando e cada
worker da GUI custaria cerca de 90 ms a mais no 22.24, e perto de 190 ms no 22.18.

Para a v1 continuar aceitando o Node 22.18, `scripts/ts-cache.mjs` guarda esse código por conta própria nas linhas 22 e 23.
O que se paga por isso:

- duas funções que o Node 22 ainda trata como experimentais, `module.registerHooks` e `module.stripTypeScriptTypes`;
- código executável guardado numa pasta temporária do usuário (barreiras em [modelo de ameaças](../../modelo-de-ameacas.md));
- um caminho de carregamento diferente conforme a versão do Node, a testar nas duas formas.

## Quando pagar

O Node 22 perde o suporte em **30 de abril de 2027**. Faça a migração quando o que vier primeiro acontecer:

- a preparação da 1.0.0 final, se ela sair depois dessa data ou se ninguém depender do 22;
- uma versão do 22 quebrar o cache próprio;
- o fim do suporte do 22.

Em 20/12/2026 o 22 ainda era 27% dos downloads diários do nodejs.org; o 24 e o 26 somavam 63%.

## O que fazer

1. `engines.node` passa a `>=24`. O teste `débito técnico` de `tests/entry.test.mjs` falha a partir daí, até o cache próprio sair.
2. Em `scripts/ts-cache.mjs`, apagar `keepStripped()` e o que só ele usa. Ficam `ownFolder()` e `enableCompileCache()`, que
   protegem e ligam o cache do Node, e o `CORE_WORKER_ARGV`, porque os workers continuam precisando ligá-lo.
3. Em `tests/entry.test.mjs`, apagar os testes do Node 22 e o do débito.
4. Regra e mensagem de versão: `scripts/node-version.mjs`, `bin/archlens`, `bin/archlens.cmd` e os testes delas. A exceção da linha
   23 some.
5. CI: tirar o Node 22 das matrizes e subir os outros jobs que o usam. **Antes do merge, o dono tira os checks `(Node 22)` dos
   obrigatórios da `next`**, ou todo PR espera para sempre.
6. Documentação: README, GUIA, CONTRIBUTING, AGENTS, CHANGELOG e, no modelo de ameaças, a menção ao núcleo sem os tipos.
