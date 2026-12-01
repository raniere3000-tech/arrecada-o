---
name: arquivos-pesados-navegador
description: Como fazer um painel web estático (GitHub Pages, sem servidor) ler no Chrome/Edge arquivos muito grandes (CSV de GBs, Excel .xlsx de centenas de milhares de linhas, cadastros, bases de cluster) sem travar nem estourar a memória. Use sempre que um painel precisar ler planilhas ou CSVs grandes de uma pasta local, quando um arquivo aparecer como "não usado"/"não foi possível ler", quando a aba do navegador travar ou fechar ao carregar a pasta, ou quando pedirem para o painel "aguentar arquivos pesados".
---

# Arquivos pesados no navegador (Chrome/Edge)

O painel roda inteiro no navegador. O limite não é o disco: é a **memória da aba** e o **tamanho máximo de um texto em JavaScript (~512 MB)**. Quase toda falha com arquivo grande vem de carregar o arquivo inteiro de uma vez. A regra é: **ler por partes, guardar só o necessário, e nunca montar a planilha inteira na memória.**

## 1. Sempre num Web Worker

- Toda leitura e agregação roda num `Worker` (ex.: `leitor.worker.js`), nunca na página. A página só recebe resultados pequenos (somas, listas tipadas).
- Mande os resultados com **transferência** (`postMessage(dados, [buffers])`) para não copiar arrays grandes.
- Mensagens de progresso (`avisa("progresso", …)`) a cada poucos MB, para o usuário ver que está andando.

## 2. CSV: em fluxo, linha a linha

- `file.stream().getReader()` + `TextDecoder(..., { stream: true })`; corte por `\n` e guarde só o resto da última linha.
- Detecte a codificação nos primeiros 64 KB: UTF-8 válido, senão `windows-1252` (padrão do sistema comercial).
- Ache o cabeçalho pelo **nome das colunas** (sem acento, maiúsculas, sem espaços), não pela posição.
- Nunca faça `await file.text()` em arquivo grande.

## 3. Excel (.xlsx) grande: não use o SheetJS para ler a planilha inteira

O SheetJS (`XLSX.read`) descompacta a aba inteira num texto só e monta todas as células como objetos. Acima de ~10 MB de .xlsx (ou poucas centenas de milhares de linhas × 20+ colunas) isso passa do limite de texto ou da memória: a leitura falha e o arquivo vira "não usado". Mesmo com `sheetRows`, ele descompacta tudo.

Para arquivos acima de um limite (ex.: `XLSX_GRANDE = 10 MB`), leia o .xlsx **em fluxo**:

1. **Índice do zip**: leia só o fim do arquivo (`file.slice(...)`), ache o "End of Central Directory" e o índice central; trate **zip64** (arquivos > 4 GB ou muitas entradas).
2. **Descompactar em fluxo**: para cada entrada, `file.slice(inicio, fim).stream().pipeThrough(new DecompressionStream("deflate-raw")).pipeThrough(new TextDecoderStream())`.
3. **Textos compartilhados** (`xl/sharedStrings.xml`): leia em fluxo, cortando em `</si>`, e guarde num array.
4. **Abas** (`xl/workbook.xml` + `xl/_rels/workbook.xml.rels`): pegue o nome e o arquivo de cada aba.
5. **Linhas**: leia a aba em fluxo cortando em `</row>`; em cada bloco, extraia as células com uma expressão regular (`<c r="A1" t="s"><v>…</v></c>`), convertendo a letra da coluna em índice e `t="s"` em texto do array.
6. **Pare cedo** quando só precisa do cabeçalho (reconhecer o tipo da planilha): leia as 15 primeiras linhas e cancele o leitor (`reader.cancel()`).

Arquivos pequenos continuam no SheetJS (mais simples e lê datas formatadas).

## 4. Guarde só o que vai usar

- Ao ler um cadastro de 700 mil linhas, guarde **só as colunas necessárias** (ex.: matrícula → superintendência), num `Map`.
- Matrícula como **número** (`chaveLig`), não texto; combinações (cidade × subcategoria × perfil) como **índice**.
- Somas em **arrays tipados** (`Float64Array`, `Uint32Array`, `Uint16Array`), não em objetos por linha.
- Nada de guardar a linha inteira do arquivo.

## 5. Dados detalhados só na hora do download

- Nome do cliente, endereço e as demais colunas do cadastro **não ficam na memória**. Quando o usuário baixa um analítico, o worker procura **só as matrículas daquela lista** nos arquivos (em fluxo) e guarda o resultado num cache enquanto a página estiver aberta.
- O próximo download com as mesmas matrículas sai na hora.
- Bases com milhões de linhas (ex.: "base completa") não recebem essas colunas: o arquivo ficaria grande demais.

## 6. CSV de saída em blocos

- Monte o CSV em partes: junte linhas até ~4 MB, vire um `Blob`, e continue. No fim, `new Blob([cabecalho, ...blobs])`.
- Nunca `linhas.join("\n")` com milhões de linhas: estoura o limite de texto.
- Avise quando passar de 1.048.576 linhas (limite do Excel).

## 7. Cache no navegador (IndexedDB)

- Guarde o resultado já processado de cada arquivo no IndexedDB, com a chave: caminho + tamanho + data de modificação + versão da leitura (`CACHE_VERSAO`) + assinatura dos arquivos que influenciam a leitura (perfil, cadastro).
- Mudou o formato do que é guardado? **Aumente `CACHE_VERSAO`**, senão o navegador usa o cache antigo.
- Limpe as entradas que não foram usadas na leitura atual.

## 8. Diagnóstico para o usuário

- Na aba Dados, liste **cada arquivo** com o uso ("Cadastro", "Perfil", "Não usado") e o **motivo** quando não foi usado ("não foi possível ler: …", "sem as colunas …").
- Mostre quantas matrículas/linhas foram lidas de cada arquivo (ex.: "Superintendência pelo cadastro: 750.000 matrículas (Leste 750.000)").
- Tenha uma ferramenta "Conferir matrícula" que procura uma matrícula em todos os arquivos e diz se e por que ela foi contada.

## 9. Como testar

- Gere um arquivo de teste do tamanho real (ex.: `xlsxwriter` com `constant_memory`, 750 mil linhas × 24 colunas ≈ 70 MB).
- Abra o painel no Chrome com o Playwright, carregue a pasta e confira: o arquivo é reconhecido, o total de linhas lidas bate e o tempo de carga (alvo: segundos, não minutos).
- Nunca suba arquivos de dados (`.xlsx`, `.csv`) para o repositório: têm nomes de clientes.

## Sinais de que o problema é tamanho

- Arquivo aparece como "Não usado" ou "planilha não usada" mesmo tendo as colunas certas.
- A aba do Chrome fica branca ("Ops, ocorreu um erro") ao carregar a pasta.
- Uma superintendência inteira cai em "Sem SUP" depois de trocar o cadastro por um maior.
- O problema começou quando o arquivo cresceu (ex.: o triplo de linhas do anterior).
