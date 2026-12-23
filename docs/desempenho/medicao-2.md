# Medição de desempenho 2 (P05, ciclo 2)

## Releitura da base

**Causa confirmada e corrigida.** O servidor relia a base inteira a cada 5 s na thread que atende os pedidos. Na base
grande em markdown cada leitura leva cerca de 4,2 s: um clique que caía dentro dela esperava a leitura acabar. Agora o
servidor confere os arquivos e só relê quando algo mudou, fora dessa thread.

### O que foi medido

Base sintética grande em markdown (14 053 elementos, 14 mil arquivos), a mesma base leve do nível 2 da
[medição 1](medicao-1.md), na mesma máquina. Servidor em processo próprio, com perfil de CPU, e Chromium real. Cada série
tem 5 aberturas da unidade `bu-1` pelo Explorador, cada uma com servidor e página novos. O clique vem 0, 1, 2, 3 e 4 s
depois de a página ficar pronta, para cair em pontos diferentes do ciclo de 5 s. As séries com e sem releitura
(`pollMs` muito alto) foram intercaladas. Os valores são medianas, com a faixa entre parênteses.

**O gesto não é o da medição 1.** A unidade tem 200 caixas e 264 ligações e hoje passa do limite do desenho: a GUI
responde com a lista de sistemas, e o diagrama só vem com "Desenhar tudo mesmo assim". Os 10,2 s da medição 1 iam até o
diagrama; as duas etapas aparecem separadas aqui.

| Etapa | Antes, com releitura | Antes, sem releitura | Depois, com conferência | Depois, sem conferência |
|---|---|---|---|---|
| Do clique até a lista | 2,13 s (0,42–3,89) | 0,36 s (0,33–0,43) | 0,40 s (0,37–0,44) | 0,42 s (0,36–0,47) |
| "Desenhar tudo mesmo assim" até o diagrama | 5,80 s (5,57–10,3) | 3,73 s (3,49–4,03) | 3,76 s (3,72–4,20) | 3,78 s (3,70–3,91) |

A lista já cabia no orçamento de 5 s antes da correção. O que a releitura custava era 1,77 s dos 2,13 s (83%) na mediana
e até 3,5 s no pior caso; no desenho completo, 2,07 s.

### Para onde ia a espera até a lista (antes)

| Parcela | Tempo | Como foi obtida |
|---|---|---|
| Releitura da base | 1,65 s (0–3,18) | perfil de CPU: tempo da leitura na thread que atende, entre o clique e a lista |
| Interface e clique | 0,24 s (0,20–0,27) | do clique até o pedido sair do navegador; inclui o custo da automação |
| Catálogo | 0 | não é pedido de novo ao trocar de visão |
| Transferência | menos de 10 ms | resposta de 14 kB |

As parcelas são medianas de cada coluna e não somam exatamente o total. O perfil mostra ainda 0,33 s (0,01–0,54) de outros
trabalhos nessa thread, que sem a releitura caem para 9 ms.

### O que mudou

- **A cada 5 s o servidor confere** caminho, datas e tamanho dos arquivos da base, sem abri-los. Nada mudou: não lê.
- **Mudou: lê numa thread à parte**, e o modelo antigo segue respondendo até o novo ficar pronto.
- **A conferência é síncrona, em fatias de 5 ms**, dando a vez aos pedidos entre elas. O `stat` assíncrono, a escolha
  óbvia, ocupou a thread muito mais:

| Conferir 14 058 arquivos | Thread ocupada |
|---|---|
| `fs.promises.stat`, todos juntos ou de 8 em 8 | 0,72 a 0,78 s |
| `statSync` | 0,04 s |
| A conferência inteira, como ficou (pastas e resumo incluídos) | 0,12 s, com no máximo cerca de 20 ms sem atender |

- **Uma edição aparece em cerca de 4,4 s** depois da conferência que a encontra. Trocar o modelo ocupa a thread que atende
  por 0,34 a 0,41 s, com no máximo 0,16 s seguidos.

### O que continua igual

- **A primeira carga** ainda é síncrona: o servidor leva cerca de 4,2 s para começar a atender essa base.
- **A documentação de um elemento** ainda lê a base inteira na thread que atende (`readDoc` do conector markdown). Isso foi
  visto no código, não medido.
