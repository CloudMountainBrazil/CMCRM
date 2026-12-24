# Manual do CMCRM — como manter

Fonte: `MANUAL_DO_USUARIO.md` e `MANUAL_DE_ADMINISTRACAO.md`. O `pnpm --filter web build` roda
`build-manual.mjs`, que gera as páginas em `apps/web/public/manuais/` (fora do git) e, com isso,
elas vão dentro da imagem do web, em `/manuais/`. Funciona sem internet. Para gerar à mão:
`node manuais/build-manual.mjs`.

| Página em `/manuais/` | Quando |
| --- | --- |
| `manual-usuario.html`, `manual-administracao.html` | instalação sem a integração Pre-Sales (CMPCP) |
| `manual-usuario-com-cmpcp.html`, `manual-administracao-com-cmpcp.html` | instalação com a integração |

## Regras de texto

Organizar por tarefa ("Como faço para...?") e ter referência por tela. Passo a passo numerado,
frase curta, sem termo de programador, com o rótulo exato da tela em **negrito**. Só entra o que o
código e a tela confirmam. Dados fictícios.

## Marcação

- Título: `## Como faço para criar uma tarefa? {#tela-tarefas}`. Sem `{#...}`, a âncora é o título
  sem acento.
- Passos: `1.`, `2.`... Subitens recuados com `-`.
- Avisos: `> **Dica:** ...`, `> **Atenção:** ...`, `> **Limitação:** ...`
- Só numa edição (linhas próprias, sem aninhar):
  `<!-- modo:com-cmpcp -->` ou `<!-- modo:sem-cmpcp -->` ... `<!-- /modo -->`
- Imagem (arquivo em `imagens/`):
  `**[PRINT: tarefas.png | o que a imagem mostra]** *(legenda opcional)*`
- Vídeo (vídeo e `.vtt` em `videos/`, capa em `imagens/`; na impressão sai a capa):
  `**[VIDEO: tarefas.mp4 | o que o vídeo mostra | capa: tarefas-capa.png | legenda: tarefas.vtt]**`
- Links: só `#ancora`, `MANUAL_X.md#ancora` e `mailto:`. Não há link para fora.

O build falha, sem gravar nada, com link ou âncora quebrados, âncora repetida, arquivo ausente,
imagem sem descrição ou marcação de modo malformada.

## "Ajuda desta tela"

Seção que explica uma tela recebe âncora `tela-<nome>` e uma linha em
`apps/web/src/shell/manual.ts`. O teste exige os dois lados.
