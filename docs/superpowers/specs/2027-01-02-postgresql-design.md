# PostgreSQL como base do servidor

- **Data:** 2027-01-02
- **Brief:** [P12](../roadmap-produto/P12-conectores-remotos.md), ciclo do PostgreSQL
- **Linha:** v1 (`next`). Três entregas, cada uma com plano e PR próprios.

## Intenção

Um time de arquitetura guarda a base do servidor num PostgreSQL: várias pessoas editam sem perder mudança, nenhuma gravação fica pela metade, e o
Power BI lê os mesmos dados. O primeiro caso real é **levar uma base que já existe, em pasta, para o PostgreSQL**.

No caminho, o servidor deixa de consultar de tempos em tempos uma base que ninguém está usando, qualquer que seja o conector.

## Decisões do dono

1. **Só PostgreSQL** agora. Recomendado para o servidor, não obrigatório; o uso local segue com json ou markdown.
2. **Uma linha por objeto:** colunas para o que se consulta e o objeto completo em JSON ao lado.
3. **Leitura oficial** por visões SQL documentadas e um usuário só de leitura, para Power BI e similares.
4. **A cópia da base continua na memória** do servidor, em todos os conectores. Conferir se ela mudou passa a acontecer **só no uso**; parada por
   30 minutos, sai da memória.
5. **Se o banco cair,** quem usa continua vendo a última leitura, com aviso. A cópia não vai para o disco.
6. **Copiar uma base entre conectores** sai junto com o conector. A origem fica intacta.
7. **Skills e CLI não consultam nem editam a base do banco** até o P17. Até lá a edição é pela tela e pelo chat.
8. Já decididos antes: `org_id` e RLS forçada desde o primeiro esquema (D1); nenhuma extensão ou serviço de uma nuvem (D8); só o servidor fala
   com o banco (R4), com a exceção dos comandos de administração e das ferramentas de leitura do item 3.

O resto deste documento são propostas a partir delas.

## Metas

1. Base parada não gera consulta nenhuma, em conector nenhum, além da cópia de segurança agendada.
2. Ver, buscar e perguntar continuam tão rápidos quanto hoje.
3. Uma gravação entra inteira (modelo, notas, documentação e histórico) ou não entra.
4. Uma base em json, markdown ou gbrain vai para o PostgreSQL com um comando, e volta com outro, sem diferença de
   conteúdo. Para markdown, só se os ids couberem em nomes de arquivo; json aceita todos.
5. Um analista monta um relatório no Power BI sem conhecer o formato interno do archlens.

## Fora do escopo

- **Réplicas** (P16), **várias cópias do servidor** (P08-B), **propostas no banco** (P09-1). O esquema prepara os três e não entrega nenhum.
- **CLI, skills e MCP sobre a base do banco** (P17).
- **Responder às visões por SQL.** Regras de visão, impacto e validação continuam no núcleo, únicas para todos os conectores.
- **Outros bancos,** S3 e neo4j. Administrar o PostgreSQL: instalar, dimensionar, copiar e atualizar.
- **Várias organizações em uso.** O isolamento existe e é testado; a organização é sempre `default`.
- **Atualizar sozinha uma tela aberta e parada.** Como hoje, ela percebe a mudança na próxima ação.
- **Login no banco por identidade da nuvem** (IAM, Entra). Usuário e senha por variável de ambiente.

## Anti-metas

- **Tratar "fora do ar" como "não existe".** Sem resposta do banco, nada é criado, apagado ou dado como removido.
- **Gravar a partir da cópia** sem conferir no banco.
- **Dois motores de regras,** um em SQL e outro no núcleo.
- **Dependência nova no núcleo ou no plugin.** O driver fica só no servidor da GUI.
- **Dois lugares oficiais para a mesma base** sem que o administrador saiba qual vale.

## Abordagens consideradas

**Como guardar a base.** Medido num PostgreSQL 16 local, renomeando um elemento numa base de 14 mil:

| | Gravado | Campo novo no archlens | Versão antiga da base |
|---|---|---|---|
| **1. Uma linha por objeto (escolhida)** | 1,3 KB, 3 ms | sem migração | refeita pelas mudanças |
| 2. Um documento por versão | 1,2 MB, 76 ms | sem migração | direta |
| 3. Tudo em colunas | 0,7 KB, 3 ms | migração a cada vez | refeita pelas mudanças |

**Como saber que a base mudou:** relógio (hoje), **conferir no uso (escolhida)**, aviso do banco (`LISTEN/NOTIFY`) ou consultar o banco a cada
pedido. O aviso do banco exige conexão sempre aberta, não passa por PgBouncer em modo transação e não dispensa a conferência; fica para o P08-B. A
consulta a cada pedido obrigaria a reescrever as regras em SQL.

**Como migrar:** pela tela, esperar a API, ou **um comando de administrador ao lado do servidor (escolhida)**, como o `login-check`.

## O que o código mostra hoje

- O relógio (`apps/gui/server/bases.ts`) roda sempre: a cada 5 s olha a data de todos os arquivos de cada base local, e a cada 30 s relê inteira
  cada base do gbrain.
- Quando uma leitura falha, a cópia é descartada (`fail`) e a base some para todos até a próxima leitura boa.
- A conferência de conflito (`expect`), a aplicação das operações (`applyOps`) e a versão (`contentVersion`) são funções puras. O conector do
  PostgreSQL usa as mesmas.
- `store convert` troca o conector **dentro da mesma pasta** e não tem como ter um banco de destino. De markdown para json, perde a documentação das
  páginas.
- O servidor supõe uma pasta em alguns pontos: saídas geradas depois de gravar, cópia agendada, criação da base vazia.

---

## Entrega 1 — Conferir só no uso

Vale para os conectores que já existem. Não depende de banco.

### Regras

1. **Uso** é qualquer pedido que precise do conteúdo de uma base: catálogo, visão, busca, detalhes, pergunta, plano, gravação. Não são uso: listar as
   bases, `/healthz`, `/readyz`, `/metrics` e a cópia agendada.
2. No uso, se a última conferência da base tem mais que o **intervalo** do conector, confere antes de responder. Pedidos simultâneos dividem a mesma
   conferência.
3. **Conferir** é barato e roda fora da fila da base, para não esperar uma gravação em curso. Só se algo mudou, a base é relida, na fila.
4. **Espera máxima de 1 segundo** por conferência e releitura. Passou disso, o pedido é respondido com a cópia e a atualização termina em segundo
   plano. A primeira leitura de uma base que não está na memória é esperada até o fim, como hoje.
5. Uma gravação feita pelo próprio servidor continua atualizando a cópia na hora.

| Conector | Como confere | Intervalo | O pedido espera? |
|---|---|---|---|
| json, markdown, formato antigo | data e tamanho dos arquivos, como hoje | 2 s | sim |
| gbrain por git | o commit atual do ramo remoto; só relê se for outro | 30 s | não |
| gbrain por MCP | relê, como hoje | 30 s | não |
| PostgreSQL (entrega 2) | o número de sequência da base | 2 s | sim |

Nos dois do gbrain, a primeira ação depois de uma pausa pode mostrar a versão anterior. Gravar não corre esse risco: sempre confere a base real.

### Sair da memória

- Base sem uso há **30 minutos** sai da memória, e o processo que a atende fecha. Um pedido em curso ou uma gravação a mantém. **Sem contato, ela não
  sai:** a cópia fica até o contato voltar, mesmo que a queda dure a noite toda.
- Ela continua na lista, com o nome que tinha, como disponível. Conta como aberta em `/readyz` e em `archlens_base_up`, e entra na cópia agendada.
- O próximo uso a lê inteira. Se for durante uma queda, não há cópia: a tela diz `Sem contato com a base; ela abre sozinha quando o contato voltar`, e
  `archlens_base_up` vai a 0.
- Ao subir, o servidor continua lendo todas as bases uma vez, para dizer logo o que está errado.

### Quando a leitura falha

São dois casos, e a diferença importa:

- **Sem contato** (rede, banco ou remoto fora, tempo esgotado, erro de disco): a cópia **fica**, e a base passa a "sem contato desde HH:MM". Ver,
  buscar, ler a documentação, perguntar e montar o rascunho continuam, pela última leitura, durante a queda toda. Gravar é recusado com o motivo, e o
  rascunho continua no navegador.
- **Resposta que não serve** (a pasta não existe mais, arquivo inválido, formato não reconhecido, a base não existe no banco): como hoje, a base sai do
  ar com o erro. Mostrar uma cópia antiga aqui esconderia um problema que alguém precisa corrigir.

Hoje quem monta o rascunho e lê a documentação é o processo da base, que fecha após 10 minutos parado ou quando há mais de oito abertos, e que perde
o que leu numa falha. Para a promessa valer, a cópia de quem atende passa a incluir a documentação, e um processo aberto durante a queda a recebe em vez
de ler a base. O aumento de memória é medido.

**`/readyz`:** uma base sem contato conta como pronta, com ou sem cópia, para a pessoa chegar à tela e ler o aviso em vez de um erro do proxy. Só
respostas que não servem, em todas as bases, continuam dando 503. Pela mesma razão, `archlens serve` não encerra ao subir se alguma base está sem contato.

Uma base com falha é tentada de novo no uso e por um relógio próprio, com espera de 5 s que dobra até 5 minutos e volta a 5 s quando alguém a usa. É o
único relógio que resta, e só existe enquanto há falha.

**Na tela:** uma faixa acima do diagrama, que não cobre nada:

```
┌──────────────────────────────────────────────────────────────────┐
│ Sem contato com a base desde 14:32. Você vê a última leitura;    │
│ aplicar volta quando o contato voltar. Seu rascunho está guardado.│
└──────────────────────────────────────────────────────────────────┘
```

O botão Aplicar fica desligado e diz o mesmo motivo. Enquanto a faixa aparece, a tela pergunta o estado a cada 10 segundos; é isso que a faz sumir
sozinha. Sem rascunho, a última frase não aparece.

**Para quem administra:** o log diz uma vez que perdeu o contato e uma vez que voltou, com a base e o código do erro. Métrica nova:
`archlens_base_stale{base}`, 1 enquanto responde com a cópia. `archlens_base_up` continua 1 nesse caso.

---

## Entrega 2 — Conector PostgreSQL e migração

### Configuração

No `archlens-gui.json`, um banco é declarado uma vez e cada base diz onde mora. `path` e `store` são exclusivos:

```json
{
  "databases": { "principal": { "urlEnv": "ARCHLENS_DB_URL", "adminUrlEnv": "ARCHLENS_DB_ADMIN_URL", "caFile": "/config/ca.pem" } },
  "bases": [
    { "id": "corporativo", "store": { "kind": "postgres", "database": "principal", "base": "corporativo" } },
    { "id": "varejo", "path": "/data/varejo/architecture" }
  ]
}
```

- **Os endereços vêm de variáveis de ambiente.** O JSON traz só o nome da variável. Um endereço escrito no JSON é recusado, sem repeti-lo na
  mensagem. `adminUrlEnv` só é lida pelos comandos `archlens db`.
- **`base`** é opcional e vale o `id`. Duas entradas não podem apontar para a mesma base.
- **TLS com certificado conferido** é obrigatório, menos para `localhost` e socket local. Numa rede interna sem TLS, o administrador escreve
  `"tls": "off"`, e o servidor avisa ao subir.
- **`"create": true`** cria a base vazia se o banco responder que ela não existe. Sem contato, não cria nada.
- O `archlens.json` de uma pasta **não** passa a aceitar `postgres`: a CLI e as skills não têm driver nem credencial.

### O esquema

Esquema SQL `archlens`. Toda tabela tem `org_id`, e toda chave, índice e unicidade começa por ele.

| Tabela | Colunas próprias | Guarda |
|---|---|---|
| `base` | `id`, `name`, `version`, `seq`, `manifest`, `updated_at` | a base, a versão do conteúdo e o número da última gravação |
| `element` | `id`, `position`, `type`, `name`, `parent_id`, `group_id`, `status`, `version`, `data` | um elemento |
| `relationship` | `id`, `position`, `type`, `from_id`, `to_id`, `status`, `version`, `data` | uma relação |
| `view` | `key`, `position`, `version`, `data` | uma visão salva |
| `doc` | `element_id`, `version`, `text` | a documentação de um elemento |
| `note` | `name`, `version`, `text` | as notas da base |
| `round` | `position`, `id`, `date`, `author`, `summary`, `data` | uma rodada do histórico |
| `change` | `seq`, `ref`, `apply_id`, `round_id`, `at`, `author`, `op`, `before`, `after` | o que cada gravação mudou, objeto a objeto |

- **`data` é a verdade;** as outras colunas são tiradas dele pelo mesmo código, na mesma transação. Um teste confere que batem.
- **`seq`** sobe 1 a cada gravação que muda algo. É o que o servidor pergunta para saber se a base mudou. **`version`** da base é o `contentVersion` de
  hoje; o de cada objeto é o de `objectVersionsOf`.
- **`change` tem chave por `seq` e `ref`,** não por rodada: há gravação sem rodada no histórico, como a das notas. Esta é uma mudança minha em relação
  ao desenho apresentado. Nada é apagado dela neste ciclo.
- **A ordem original é mantida** em `position`: o que é novo vai para o fim, e a leitura põe os pais antes dos filhos, como o conector json. A
  `contentVersion` ignora a ordem, então a ida e volta a confere à parte.
- **O JSON do PostgreSQL não aceita** o caractere nulo nem pares Unicode incompletos. O conector recusa antes de gravar, dizendo o objeto.

### Isolamento

Vale o que o brief do P12 já fixou: organização declarada por transação num invólucro único (`withOrg`), nunca `SET` de sessão, leitura também em
transação, RLS habilitada e forçada em toda tabela, código do conector sem acesso direto ao pool. Papéis:

| Papel | Entra? | Pode |
|---|---|---|
| administração (dono das tabelas) | sim, só nos comandos `archlens db` | criar e mudar o esquema |
| aplicação | sim, o servidor e o `store copy` | ler e gravar linhas da organização declarada |
| dono das visões (entrega 3) | não | ler, para as visões SQL |
| leitores (entrega 3) | sim | só as visões SQL |

### Criar e atualizar o esquema

- **`archlens db migrate --config …`** cria ou atualiza o esquema, pela conexão de administração. Pode rodar de novo sem efeito; duas execuções ao
  mesmo tempo se esperam. Cada passo é um arquivo SQL numerado, na própria transação.
- **`archlens db check --config …`** confere contato, TLS, versão do PostgreSQL, versão do esquema, permissões do papel da aplicação e RLS. Não mostra
  endereço nem senha.
- Criar os papéis e o banco é do administrador do PostgreSQL. O guia traz o SQL pronto; o archlens não pede superusuário.
- **O servidor nunca migra sozinho.** Esquema mais antigo que o esperado: a base não abre e o erro diz o comando. Mais novo: abre se a migração se
  declarou compatível com servidores anteriores, para permitir voltar de versão.
- **No Kubernetes,** o chart ganha um Job opcional antes da atualização, com o segredo de administração só nele. **No Compose de produção,** um serviço
  que roda uma vez. O Compose de exemplo ganha um PostgreSQL. O chart não instala banco.
- PostgreSQL **16 ou mais novo**; o CI roda em 16 e 18.

### Ler

- A leitura completa usa uma transação `repeatable read`, para o retrato ser de um instante só.
- Com a base já lida, o conector busca em `change` só o que veio depois do `seq` que tem e atualiza a cópia. Se não conseguir ligar os números, lê tudo.
  O resultado tem de ser igual ao da leitura completa; um teste compara os dois.
- `versioning: 'object'` e `supportsDocs: true`.

### Gravar

Numa transação só:

1. trava a linha da base;
2. se o `seq` andou, atualiza a cópia;
3. confere o que o plano leu (`expect`) e os conflitos de quem chamou (`check`);
4. aplica as operações com `applyOps`, grava só as linhas que mudaram, a rodada e as linhas de `change`, e sobe o `seq`;
5. confirma.

- **Duas gravações ao mesmo tempo** na mesma base se esperam. Se não se cruzam, entram as duas; se se cruzam, a segunda é recusada com a mensagem de
  conflito de hoje.
- **Tempos:** 5 s para conectar, 10 s esperando a trava, 60 s para a transação. Estourou, nada é gravado e a mensagem diz para tentar de novo.
- **A confirmação se perdeu** (o banco caiu entre o fim e a resposta): o conector procura o `apply_id` ao voltar o contato, por até 10 s. Achou: gravou.
  Não achou: não gravou. Sem contato: diz que não sabe, pede para conferir o histórico quando voltar e **mantém o rascunho**.
- Mensagens do driver não chegam à tela nem ao log: podem trazer servidor e usuário. Vai só o código.

### Onde roda

- O conector mora em `apps/gui/server/`, com o driver `pg` nas dependências da GUI, e usa do núcleo só o que `scripts/lib/index.ts` exporta.
- **Ler e gravar** ficam no processo da base, como os outros conectores, com uma conexão cada, que fecha com ele. **Conferir o `seq`** fica no processo
  que atende, com até 2 conexões por banco. Com 8 processos no máximo, são até 10 conexões por banco. Conexão parada por 1 minuto fecha, para um banco que
  hiberna poder hibernar.
- Funciona atrás de PgBouncer em modo transação, e o CI testa isso.

### O que muda por não haver pasta

- **Saídas geradas** (`ARCHITECTURE.md`, diagramas em HTML): uma base no PostgreSQL não gera nenhuma ao gravar, e a tela não oferece gerar. O valor de
  `outputs` é preservado para quando a base voltar a uma pasta.
- **Cópia agendada e `archlens backup --config`:** a base do PostgreSQL entra, como pasta json com um arquivo a mais, o da documentação.
  Markdown não serve: recusa ids que o json e o banco aceitam, como `app:loja/web`. Se nada mudou desde a última cópia, a agendada só renova a data, sem ler a base. O detalhe de antes e depois não vai na cópia: quem o
  guarda é a cópia do próprio banco, que o guia recomenda ter.
- **Restaurar** uma cópia no banco é `store copy` a partir da pasta da cópia, que traz a documentação de volta.

### Copiar uma base entre conectores

```
archlens store copy <pasta> --to <banco>/<base> --config archlens-gui.json [--dry-run] [--replace]
archlens store copy --from <banco>/<base> <pasta nova> --as json|markdown --config archlens-gui.json [--dry-run] [--force]
```

- **`<banco>`** é o nome em `databases`; `<base>`, a base dentro dele. O comando não depende da lista `bases`: copia-se antes de trocar a entrada do JSON,
  e o `id` da tela, as permissões e as cópias continuam os mesmos.
- **Origem:** qualquer base que a CLI abra hoje, menos o formato antigo, que pede `migrate` antes. **Não é alterada.**
- **Vai tudo:** manifesto, elementos, relações, visões, histórico, notas e documentação. Para json, que não guarda documentação, é recusado sem `--force`,
  como o `store convert`. Arquivos da pasta que não são da base (diagramas, textos guardados de elementos removidos) ficam na origem, e o comando diz quantos.
- **Tudo ou nada.** O destino precisa não existir ou estar sem conteúdo. Para o banco, é uma transação; para a pasta, uma pasta temporária trocada no
  fim.
- **Conferência antes de confirmar:** relê o que gravou e compara a versão do conteúdo e cada documentação. Compara também a origem com o que leu no
  começo; se mudou, desiste.
- **`--dry-run`** faz tudo isso no banco e desfaz no fim. Diz quantos objetos iriam, o que não iria e o que impediria.
- **`--replace`** troca o conteúdo de uma base que já existe no banco, na mesma transação, com o histórico junto. Serve para repetir a migração depois
  de um ensaio. Exige que se digite o nome da base, ou `--yes` num script.
- **Ensaiar pode ser com o servidor no ar; a cópia que vale, não.** O comando só percebe mudança na origem enquanto copia. Uma edição feita na tela
  depois da cópia e antes da troca ficaria na pasta e se perderia. O guia manda parar o servidor, copiar, trocar a entrada e subir; a parada é a soma
  disso. No Compose, com `docker compose run`; no Kubernetes, com zero réplicas e um pod temporário que monta o volume, conferido no teste com kind.
- **`--verify`** só compara a pasta com o banco e diz se são iguais. Serve para conferir depois da troca.
- As rodadas antigas do histórico vão, sem o detalhe de antes e depois, que só existe a partir da primeira gravação no banco. A própria cópia não
  gera linhas em `change`.
- **No fim, o comando avisa** que a pasta antiga continua funcionando para a CLI e as skills, que o que for editado nela não chega ao banco, e como
  arquivá-la. Ele não a marca nem a apaga.

```
✓ corporativo: 412 elementos, 655 relações, 18 visões, 37 rodadas, 96 documentações
✓ conferido: o banco devolve a mesma base (versão 3f9a1c0b77de)
  ficaram na origem: 14 arquivos que não são da base (diagrams/, notes/removidos/)

Atenção: ./architecture continua funcionando para a CLI e as skills, mas não é mais a base oficial.
O que for editado nela não chega ao banco. Arquive a pasta quando confirmar que está tudo certo.
```

### O guia

Parte nova em `docs/servidor.md`: preparar o banco, conectar, migrar (ensaiar, parar o servidor, copiar, trocar a entrada no JSON, subir, conferir,
arquivar a pasta), voltar atrás, cópias e o que fazer quando o banco cai. Para consultar pelas skills até o P17, exportar uma cópia em markdown, **só para leitura**.

---

## Entrega 3 — Leitura por SQL

- Esquema `archlens_bi`, com uma visão por assunto e só colunas simples, sem JSON:

| Visão | Uma linha por |
|---|---|
| `bases` | base: nome, versão, última mudança |
| `elements` | elemento: nome, tipo, tipo C4, pai, grupo, situação, tecnologia, descrição, dono |
| `element_properties`, `element_tags` | propriedade e etiqueta de um elemento |
| `relationships` | relação: tipo, origem e destino com nome, situação, tecnologia, descrição |
| `relationship_properties`, `relationship_tags` | propriedade e etiqueta de uma relação |
| `saved_views` | visão salva: chave, título, notação, nível |
| `history` | rodada: data, autor, resumo, quantos criados, mudados e removidos |
| `changes` | objeto mudado: quando, por quem, operação, nome antes e depois |

- **Compromisso:** dentro da v1, visões e colunas só são acrescentadas. As tabelas do esquema `archlens` são internas e podem mudar.
- **Quem lê:** o administrador cria um usuário do PostgreSQL e libera bases para ele:
  `archlens db reader <usuário> --bases corporativo,varejo --config …` (ou `--all`; `--remove` tira o acesso).
- **As permissões do login do archlens não valem aqui.** Quem tem esse usuário lê as bases liberadas a ele, seja quem for. O guia e o comando dizem
  isso. Por isso não há padrão: sem `--bases` nem `--all`, o comando recusa.
- **A organização de um leitor vem de uma tabela** ligada ao usuário da sessão, nunca de `app.org_id`, que o próprio leitor poderia mudar.
- O leitor tem limite de 30 s por consulta e só transações de leitura, definidos no SQL do guia.
- **Power BI:** o guia mostra a conexão com o conector PostgreSQL dele e um modelo simples de relacionamentos. Não há como testá-lo no CI; o guia diz o
  que foi conferido, que são as consultas SQL.

---

## Erros que a pessoa vê

| Situação | Mensagem |
|---|---|
| Banco fora do ar, aplicar | `Sem contato com a base desde 14:32; nada foi gravado. Seu rascunho está guardado.` |
| Confirmação perdida | `Não consegui confirmar se a mudança entrou. Quando o contato voltar, confira o histórico antes de aplicar de novo. Seu rascunho está guardado.` |
| Esquema antigo | `O banco precisa ser atualizado por quem administra o servidor.` No log: o comando. |
| Base não existe no banco | `base "x" não existe no banco "principal"; crie com "create": true ou traga com "archlens store copy"` (log e comando) |
| GUI sem dependências instaladas | o comando `db` ou `store copy` diz como instalá-las |

## Como saber que deu certo

**Entrega 1**
- Dez minutos sem uso, com uma base de cada conector: nenhuma leitura de arquivo, comando git ou consulta.
- Uma mudança feita por fora aparece na primeira ação depois de 2 s (json e markdown).
- Com a conferência travada, a visão responde em até 1 s a mais, com a cópia.
- Numa queda de mais de 30 minutos, com o processo da base já fechado: ver, ler a documentação e montar um rascunho funcionam.
- Remoto do gbrain fora do ar: a visão responde, a faixa aparece, aplicar é recusado e, na volta, tudo se normaliza sem ação manual.
- `docs/desempenho`: abrir visão, buscar e aplicar não pioram além da variação da medição anterior.

**Entrega 2**
- A suíte de contrato passa contra PostgreSQL 16 e 18 reais, direto e por PgBouncer.
- json → PostgreSQL → json e markdown → PostgreSQL → markdown devolvem a mesma base, com todos os exemplos e a base grande de medição, na
  mesma ordem. Uma base com o id `app:loja/web` migra, entra na cópia agendada e é restaurada.
- Derrubar o banco em cada passo da gravação deixa a base como antes ou com a mudança inteira.
- Isolamento: com duas organizações, toda tentativa cruzada falha, pelo conector e por SQL com o papel da aplicação; sem organização declarada, vêm
  zero linhas; uma conexão devolvida ao pool não enxerga a organização anterior. Um teste de esquema reprova tabela sem `org_id`, sem política ou sem RLS
  forçada, e índice que não comece por `org_id`.
- Banco fora ao subir, com e sem a porta interna: o servidor sobe, a pessoa chega à tela, a base aparece sem contato, nada é criado e ela abre quando o banco volta.
- Nenhuma mensagem, log ou resposta traz endereço, usuário ou senha do banco.
- Instalar o plugin sem as dependências da GUI continua funcionando como hoje.
- Medido: aplicar, abrir e conferir na base grande, com e sem 5 ms de rede.

**Entrega 3**
- Um leitor lê só as bases liberadas, não grava, não vê as tabelas internas e não muda de organização alterando `app.org_id`.
- Um teste fixa nomes e tipos das colunas: tirar ou mudar uma reprova.

## Impacto no resto do projeto

- **archlens-ask:** sem impacto. O formato das páginas do gbrain e as consultas não mudam.
- **GUI:** muda o servidor e acrescenta a faixa. A ponte do iframe e `viewData` não mudam.
- **Formato da base e linha 0.x:** nada novo no `archlens.json` nem no `model.json`. Uma base exportada do banco abre na 0.x.
- **Skills:** sem mudança.
- **P16:** `change` com `seq` é a fila que ele consome. Registrar lá e no P17 a regra "fora do ar não é removido": réplica nunca é esvaziada porque o
  primário não respondeu, e a lista de ferramentas do MCP não muda quando a base cai.

## Deixado para quem constrói

Nomes de arquivos e funções; como dividir o conector; tamanho dos lotes da carga; índices além das chaves e das pontas de relação; formato interno das
migrações; texto final do guia.
