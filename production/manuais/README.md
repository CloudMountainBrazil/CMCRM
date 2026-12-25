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
- Capítulo do índice: `<!-- capitulo: Vender -->` antes da primeira seção dele. O índice mostra só a
  ação (sem "Como faço para"), um capítulo aberto por vez.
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

## Capturas de tela

As imagens de `imagens/` saem de uma pilha descartável: banco novo, semente fictícia do produto
(`seed-demo --criar-org-local`), API e web a partir de imagens prontas. Nenhum dado real entra.
Precisa de Docker e do Playwright de `e2e/` instalado.

```bash
cd production/manuais/capturas
D=$(mktemp -d); chmod 711 "$D"; trap './pilha.sh descer "$D"; rm -rf "$D"' EXIT
API_IMG=cmcrm-api:<commit> WEB_IMG=cmcrm-web:<commit> ./pilha.sh subir "$D"
SENHAS="$D/saida/senhas" node capturar.mjs            # ou só algumas: capturar.mjs kanban
```

Tela que mudou: rode de novo com a imagem nova. Imagem ainda sem captura fica em comentário
(`<!-- IMAGEM: ... -->`) e não aparece na página.

### Processos (o caso de ponta a ponta)

Os processos do manual do usuário usam um só caso, montado pela tela, em ordem, numa pilha **nova**:

```bash
SENHAS="$D/saida/senhas" node processos.mjs
```

A pilha sobe também o Temporal e o worker (`WORKER_IMG`), que a automação e o esquecimento
(LGPD) precisam. Ela não tem CMSaaS: o quadro de consumo de IA não carrega e não é fotografado.

`processos.mjs` preenche, marca o ponto (`lib.mjs`) e fotografa; grava no banco descartável. Para web
compilado localmente, use `WEB_DIST=<apps/web/dist>` no `pilha.sh` (compile com `VITE_API_BASE_URL=/api`).

## "Ajuda desta tela"

Seção que explica uma tela recebe âncora `tela-<nome>` e uma linha em
`apps/web/src/shell/manual.ts`. O teste exige os dois lados.
