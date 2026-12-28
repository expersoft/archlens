# Identidade visual, corte 2: o diagrama

- **Data:** 2026-12-28
- **Brief:** [P19](../roadmap-produto/P19-identidade-visual-da-gui.md), corte 2
- **Corte 1:** [a moldura](2026-12-10-identidade-visual-da-gui-corte-1-design.md) (feito)
- **Linha:** v1 (`next`). Um PR.

## Intenção

No corte 1 a moldura da GUI ficou neutra e o âmbar passou a marcar só o que está em foco. O diagrama ficou de fora: usa
a fonte do sistema, marca a seleção com um amarelo próprio e, na página avulsa, dá conselhos com nomes de opções da
CLI. Este corte leva a mesma ideia para dentro do desenho, na GUI e no HTML autônomo.

## Metas

1. Ao selecionar um elemento, ver primeiro o que está ligado a ele, sem perder até onde a cadeia vai.
2. O âmbar no diagrama significa só foco. A âncora da visão deixa de se confundir com a seleção.
3. O diagrama usa a mesma fonte da GUI, sem nada da rede.
4. O aviso de texto pequeno da página do diagrama fala com quem lê, sem citar opção de spec nem da CLI.

## Fora do escopo

- As cores das camadas ArchiMate, dos tipos C4 e das direções (azul e laranja), e o resto da paleta da página.
- O layout: posição e tamanho de caixas e linhas não mudam em nenhuma visão.
- A forma do cartão, da gaveta, da matriz e da barra da página avulsa (só trocam de fonte).
- O motivo mostrado quando uma visão fica fora da página: é a mensagem do núcleo, para quem mantém a base.
- A nota de layout que a GUI mostra quando a visão pede um estilo que não se aplica. Ela ainda cita o nome do estilo.

## Anti-metas

- **Texto ilegível para parecer discreto.** O que está em meia força continua legível.
- **Afrouxar a segurança além do necessário.** A única permissão nova é fonte embutida (`data:`).

## Abordagens consideradas

O que acende ao selecionar. O dono comparou as três em imagem e escolheu a B:

| | O que acende | Troca |
|---|---|---|
| A | Só os vizinhos | Mais limpo; o impacto indireto some |
| **B** | **Vizinhos cheios, resto da cadeia em meia força** | **Mostra o perto sem perder o alcance; sobra mais coisa acesa em visão muito ligada** |
| C | Cadeia inteira por igual, como hoje | Não diferencia perto de longe |

## Decisões

### A lente

Vale sempre que há um elemento selecionado: por clique, pelo teclado ou a pedido da GUI. Sem botão nem modo novo.

| Grupo | Quem é | Aparência |
|---|---|---|
| Selecionado | o elemento | cheio, com anel e halo |
| Vizinhos | quem tem relação com o selecionado, em qualquer direção, e quem está desenhado logo dentro ou logo em volta dele | cheios |
| Cadeia | o que a travessia de hoje alcança e não é vizinho | meia força |
| Resto | todo o resto | esmaecido como hoje |

- **A travessia não muda.** São os mesmos elementos e linhas de hoje, só separados em dois grupos.
- **Caixas aninhadas são a única soma.** Hoje, selecionar uma caixa esmaece o que está dentro dela, porque o
  aninhamento toma o lugar da linha. Passam a contar como vizinhos os filhos diretos e a caixa que contém o
  selecionado. Isso não estende a cadeia: a travessia não segue pelo aninhamento.
- **Linhas:** a que toca o selecionado fica cheia; outra linha da cadeia fica em meia força, mesmo que ligue dois
  vizinhos. As cores e as pontas continuam mostrando a direção.
- **Meia força:** forma, contorno, ícone e linha a 45% de opacidade; o **texto fica cheio, na cor de texto da página**
  (`--ink`), inclusive o das etiquetas das linhas. Esmaecer a caixa inteira não serve: no C4 claro o texto branco cai a
  menos de 2,5:1. Com esta regra, todo texto de tipo C4 e de camada passa de 4,5:1 nos dois
  temas. O texto secundário do C4 (tecnologia e descrição) perde a transparência de 90% enquanto está em meia força.
- **Anel e halo:** o anel é um traço `#E8A33D` de 5 px (unidades do desenho) por fora da borda, que mantém a cor da
  camada. O halo é um traço mais largo, cerca de 13 px por fora, da mesma cor a 28%. Os dois seguem a forma do
  elemento (cilindro, pessoa, cápsula) e ficam atrás dela. O desenho à mão da prévia usa o mesmo anel.
- **Estados do elemento continuam visíveis:** planejado, descontinuado, removido e as marcas de mudança não mudam. Quem
  já é desenhado mais fraco (descontinuado, removido, moldura de contexto) soma os dois efeitos e fica fora da regra de
  contraste.
- **Mapa resumido:** só tem ligações diretas, então não há meia força.

### Âncora e foco da visão

- Ganham um **anel neutro**: traço `--ink` de 2,5 px por fora da borda, sem halo. Vale também no desenho à mão.
- Âncora selecionada mostra só o anel âmbar; ao limpar a seleção, o neutro volta.
- `--focus` passa a `#E8A33D` nos dois temas. O pulso da animação, o brilho ao passar o mouse e a borda do cartão fixado
  acompanham, porque também marcam atenção.

### Convivência

- **Fluxo:** as partículas aparecem nas linhas cheias e nas de meia força, estas também a 45%. As esmaecidas seguem
  como hoje.
- **Matriz, Rótulos, Legenda:** sem mudança.
- **Animar:** limpa a seleção antes, como hoje, e não usa meia força.
- **Prévia ao passar o mouse:** sem mudança, e continua desligada com seleção ativa.
- **Exportar SVG e PNG:** o arquivo sai sem esmaecimento nem meia força, como hoje. O anel da seleção e as linhas
  coloridas continuam saindo.
- **Movimento reduzido:** a lente não cria animação.

### Fonte

- **Atkinson Hyperlegible Next**, pesos 400 e 700, subconjunto latino, em toda a página do diagrama: desenho, barra,
  cartão, gaveta, matriz e ajuda. O peso 600 usado hoje cai no 700. Reserva: a pilha de fontes atual.
- **Embutida em cada HTML** como `data:` em `@font-face`. São 25 KB de fonte, 33 KB no arquivo.
- **Os `.woff2` ficam no repositório, junto do núcleo, com a licença OFL.** Quem instala o archlens não compila nada, e
  o núcleo não pode depender de pacote da GUI. Um teste confere que são os mesmos arquivos que a GUI usa.
- **Caracteres fora do subconjunto** (setas, alfabetos não latinos, latim estendido) usam a fonte reserva.
- **O layout não muda.** Nos exemplos, 593 textos medidos: largura média por caractere de 0,496 na Atkinson e 0,506 na
  Arial; o cálculo reserva 0,56. A constante fica.
- **SVG e PNG exportados** levam a fonte. As capturas do `deliver` esperam a fonte carregar.

### Segurança

- `DIAGRAM_CSP` ganha `font-src data:`.
- A CSP da GUI ganha `font-src 'self' data:`, porque o diagrama embutido herda a política da página que o abre.
- Nada mais muda: iframe sem `allow-same-origin`, script por hash, sem recurso externo. `docs/modelo-de-ameacas.md`
  registra a permissão nova.

### Aviso de texto pequeno

O brief previa dar forma estruturada ao aviso do núcleo. **Isso já existe:** o aviso leva tipo, número de elementos e
tamanho do texto, e a GUI monta o texto dela com esses dados. Falta só a página avulsa:

- Texto novo: `O texto está com cerca de 7,8 px nesta tela; o confortável é 14 px. Use a roda do mouse para aproximar,
  ou selecione um elemento e tecle F.` Os números são os da visão, com vírgula decimal.
- A CLI, que fala com quem escreve a visão, mantém a mensagem e as opções. O núcleo não muda aqui.

## Restrições

- **archlens-ask acompanha.** Ele copia `--focus` como a cor de "foco / âncora", e o desenho dele não tem seleção: só
  âncora. Passa a usar o neutro (`--ink`), para o âmbar significar a mesma coisa nos dois. Muda o `gen-ask.mjs`; `npm run
  ask` gera o `REFERENCE.md`; a cor antiga sai à mão de `RULES.md` e `EXAMPLES.md`, e um teste acusa cor antiga nesses
  textos. As cores de tipos e camadas não mudam.
- **GUI:** a ponte com o iframe não muda. Rodar `gui:test` e o e2e.
- **Cliente do diagrama:** `npm run client` depois de mudar o script; o hash das duas políticas acompanha.
- **Exemplos e a página de referência dos testes** são gerados de novo. Fora o que este documento descreve, o HTML gerado
  não muda.

## Critérios de aceite

1. Na visão `aplicacao` da loja-online, ao selecionar "API de Catálogo": DB Catálogo, Índice de Busca, Registro de
   Produto, Serviço de Catálogo e BFF ficam cheios; Web Storefront e App Mobile, em meia força; o resto, esmaecido.
2. Limpar a seleção devolve o desenho exatamente ao estado inicial.
3. O texto em meia força tem contraste de pelo menos 4,5:1 em todos os tipos C4 e camadas ArchiMate, nos dois temas
   (fora os estados já esmaecidos), conferido por teste a partir das cores do arquivo.
4. O anel âmbar só aparece na seleção; a âncora tem o neutro.
5. A página aberta por `file://` e o diagrama dentro da GUI usam a Atkinson, sem requisição de rede e sem violação de
   CSP. O PNG exportado também.
6. Nenhuma coordenada de caixa ou linha muda nos exemplos.
7. O aviso de texto pequeno não contém `focus + depth`, `collapse` nem `layers`.
8. Na `aplicacao-aninhada`, selecionar uma caixa mantém cheios os filhos diretos; selecionar um filho mantém cheia a
   caixa dele.

## O que fica para quem constrói

- Onde o anel é desenhado (no servidor, no cliente ou parte em cada um) e os nomes de classe.
- Como guardar e ler os `.woff2` no núcleo.
- A ordem das tarefas.

## Decisões do construtor do documento

Saíram da leitura independente e não foram ditas pelo dono: a soma das caixas aninhadas, a âncora neutra no archlens-ask,
os estados esmaecidos fora da regra de contraste e o motivo das visões que ficam de fora da página sem mudança.
