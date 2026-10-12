# Vocabulário de classes — Fase 1 do refactor de interface (CMCRM alinhado ao PreSales)

Decisão do dono, 10/10/2026: a interface do CMCRM passa a seguir o padrão visual do PreSales
— mas o CMCRM **mantém o tema escuro**, que o PreSales não tem. O PreSales (medido, `src/*.tsx`,
main `4af5d3f`) não usa nenhum componente compartilhado — zero Radix, zero CVA, zero
Button/Badge/Tabs — e só tem token de COR; espaçamento, raio e sombra são Tailwind puro,
escolhidos tela a tela. O CMCRM vai, nas fases seguintes, montar cada tela com classes Tailwind
inline do mesmo jeito, e aposentar o pacote `design-system`.

Este documento é o que cada tela **copia** daqui para frente. Sem componente compartilhado para
impor a forma, este vocabulário é a única defesa contra 25 telas divergindo cada uma para seu
lado. Ele não é teoria: cada assinatura abaixo é uma contagem real no código do PreSales.

---

## A. A regra de ouro

**Cor sempre por token (`bg-surface`, `text-text`, `border-border`, `bg-brand-600`), nunca
literal (`bg-white`, `border-slate-200`).** Tudo o mais — espaçamento, raio, sombra, tamanho —
é classe Tailwind inline, igual ao PreSales.

Motivo: o CMCRM mantém o tema escuro e o PreSales não. Copiar a cor literal do PreSales mata o
escuro na primeira tela que alguém esquecer de escrever a gêmea `dark:` — e com 25 telas, alguém
vai esquecer. O token resolve a cor sozinho, por tema, sem exigir que cada tela saiba que o
tema escuro existe.

## B. Cartão

```
bg-surface border border-border rounded-lg shadow-sm
```

Medido no PreSales: a assinatura de cartão aparece **42x** com `rounded-lg` contra **37x** com
`rounded-xl` e **0x** com `rounded-2xl` (`rounded-2xl` tem só 4 ocorrências no produto inteiro).
E `rounded-lg` = 0.5rem = 8px — exatamente o raio que o dono decidiu para o programa. Decisão do
dono e medição do alvo coincidem.

## C. Modal

```
bg-surface rounded-xl shadow-2xl
```

Medido: `rounded-xl` aparece **25x** junto de `shadow-2xl` no PreSales. O modal é o **único**
lugar que foge do raio de 8px do item B — registrado aqui de propósito para ninguém "corrigir"
depois pensando que é inconsistência.

## D. Botão primário

```
bg-brand-action hover:bg-brand-action-hover text-brand-action-contrast rounded-lg shadow-sm px-3 py-1.5 type-button
```

**Corrigido no censo de 12/10/2026 (Fase 2):** o botão não tem altura fixa — a frase antiga
("`h-10`, 40px, decisão do dono") estava errada; o PreSales não fixa altura de botão, só
padding (`px-3 py-1.5`) e a tipografia `type-button` (item I) definem a caixa. `h-10` saiu do
vocabulário.

A cor vai pelo token **semântico** `brand-action`, nunca por `bg-brand-600` literal na tela.
É isso que permite o tema escuro apontar `--brand-action` para outra parada da escala
(`--brand-500`, ver `tokens.css`) sem que nenhuma tela precise saber disso.

## E. Campo de formulário

```
h-[38px] rounded-lg border border-border-strong bg-surface
```

border-border-strong, nao border-border: campo e componente de interface (WCAG 1.4.11, exige 3:1); border-border e so decoracao (cartao, divisor) e mede 1,29:1 claro / 1,32:1 escuro — ver tokens.css.

Altura 38px — `--control-height-field` em `tokens.css`.

## F. Etiqueta / rótulo mono

Desde a Fase 1 dos feedbacks do dono (12/10/2026), este papel tem nome: `type-eyebrow`
(item I). A classe antiga abaixo é o que `type-eyebrow` substitui — não escreva as duas,
escreva a utility:

```
type-eyebrow text-text-muted
```

Variante com fundo (o fundo/raio/padding continuam Tailwind puro, só o texto vem da utility):

```
bg-neutral-100 text-text-muted px-1.5 py-0.5 rounded type-eyebrow
```

Por quê, e é a parte que se perde ao copiar só a classe: no PreSales a fonte monoespaçada é
recurso de **hierarquia visual**, não marcação de código — rótulo, badge, ID, metadado técnico.
Não é para bloco de código.

## G. Tabela

```
bg-surface border border-border rounded-lg overflow-hidden shadow-sm
```

envolvendo

```
<table className="w-full text-left border-collapse">
```

## H. Casca (barra de navegação)

`min-h-14` (56px), fundo escuro, texto claro. No PreSales é `bg-slate-900 text-white` — literal,
porque o PreSales não tem tema escuro para conviver com. No CMCRM é **por token**, porque a
nossa barra existe nos dois temas e não pode virar literal.

## I. Tipografia

Escala nomeada do Tailwind para tamanho de base: `text-xs` (12) / `text-sm` (14) /
`text-base` (16) / `text-lg` (18) / `text-xl` (20) / `text-2xl` (24). Base 16px
(`--font-size-base` em `tokens.css`).

**Desde a Fase 1 dos feedbacks do dono (12/10/2026)**, PAPEL de texto tem nome próprio. A
**Fase 2 (mesma data), pelo censo do código inteiro do PreSales** (`CENSO-PRESALES.md`),
corrigiu valores que a Fase 1 tinha errado e acrescentou utilities novas — a escala abaixo é a
vigente, 12 `@utility type-*` em `apps/web/src/styles.css`, ordem MANDATÓRIA do dono, padrão
PreSales. Cor NUNCA entra na utility (item A continua valendo: cor é token, separado):

| Utility          | Classes                                                       | Papel                                      |
| ---------------- | -------------------------------------------------------------- | ------------------------------------------- |
| `type-page-title`| `text-lg font-bold`                                             | título de página                           |
| `type-card-title`| `text-sm font-bold uppercase tracking-wider font-mono`          | título de card/seção/modal                 |
| `type-sub-title` | `text-xs font-bold uppercase tracking-wider font-mono`          | subtítulo                                  |
| `type-eyebrow`   | `text-[10px] font-bold uppercase tracking-wider font-mono`      | rótulo, etiqueta, label de campo           |
| `type-th`        | `text-[10px] uppercase font-mono`                               | cabeçalho de tabela (th/thead), sem negrito |
| `type-body`      | `text-xs`                                                       | valor, célula, linha, campo                |
| `type-aux`       | `text-[11px]`                                                   | texto de apoio                             |
| `type-meta`      | `text-[10px] font-mono`                                         | dado secundário mono (código, referência)  |
| `type-button`    | `text-xs font-bold font-mono`, com `px-3 py-1.5`, sem altura fixa | botão                                    |
| `type-button-sm` | `text-[11px] font-semibold`, com `px-2.5 py-1`, sem altura fixa | botão pequeno, aba em pílula               |
| `type-badge`     | `text-[10px] font-bold uppercase font-mono`                     | selo                                       |
| `type-kpi`       | `text-2xl font-bold font-mono tabular-nums`                     | indicador                                  |

**Corrigido no censo de 12/10/2026** — a Fase 1 tinha frases que a leitura linha a linha do
PreSales desfez: a etiqueta não é `text-[11px]`, é `text-[10px]` (o 11px pertence ao
`type-aux`, que a Fase 1 nem tinha); o valor/célula/linha/campo não é `text-sm` (14px), é
`text-xs` (12px) — o PreSales só usa 14px em título de card; e "11px e 10px não existem"
(frase antiga, Fase 1) estava simplesmente errada — são os dois tamanhos mais comuns do
PreSales depois do 12px, e agora têm nome: `type-aux` (11) e `type-th`/`type-meta`/
`type-badge`/`type-eyebrow` (10).

**Não mudam mais** só o botão e a aba: a frase antiga ("aba/botão = `text-sm font-medium`/
`font-semibold`, sem utility própria") ficou errada com a Fase 2 — `type-button` e
`type-button-sm` (tabela acima) substituem as duas, inclusive o padding e a ausência de
altura fixa.

**Proibido** usar `text-[13px]`, `text-[12px]`, `text-[14px]` a `text-[19px]`, ou qualquer
pixel fora das 12 utilities acima — o papel que parecia precisar de um pixel novo já tem nome
na tabela. `text-[10px]` e `text-[11px]` ficam só como as classes INTERNAS de `type-eyebrow` /
`type-th` / `type-meta` / `type-badge` (10) e `type-aux` / `type-button-sm` (11) — nunca
escritos soltos numa tela (ver item F).

O número que justifica a proibição: o app tinha, antes da Fase 1, **1011** marcações de
tamanho de fonte, **653** delas em pixel arbitrário, concentradas em 13 valores (**303x** 11px,
**136x** 12px, **125x** 13px). Foi essa fuga de escala que tornou a migração cara.

E o fato que impede um falso aceite: **trocar o token global não alcança nenhuma dessas
ocorrências literais, nem criar a utility sozinha migra uma tela.** Quem disser "tipografia
migrada" porque `styles.css` ganhou os 12 `@utility type-*` está errado — a migração real é
tela a tela, trocando cada `text-[Npx]` por uma das 12 utilities da tabela, e cada botão com
`h-N` fixo pela anatomia sem altura de `type-button`/`type-button-sm`.

**Confirmado em 12/10/2026 (Fase 2)**: `grep -rnE "text-\[[0-9.]+px\]" apps/web/src --include=*.tsx --include=*.ts`
= 0 — nenhuma tela escreve pixel arbitrário de texto. As únicas 6 ocorrências que sobram no
grep sem o filtro de extensão são as definições das próprias utilities em `styles.css`
(`text-[10px]` dentro de `type-eyebrow`/`type-th`/`type-meta`/`type-badge`, `text-[11px]`
dentro de `type-aux`/`type-button-sm`) — não contam como regressão, são a origem da utility.

O gate `pnpm --filter web verify:theme-css` (`scripts/check-theme-css.mjs`) tem 17 sentinelas
no total; 12 cobrem as utilities `type-*` desta tabela. Elas são `@utility` em `styles.css`, e
a emissão no build de produção é garantida por
`@source inline("type-page-title type-card-title type-sub-title type-eyebrow type-body type-aux type-badge type-kpi type-th type-meta type-button type-button-sm")`
— sem essa linha, o Tailwind v4 varre só o próprio `src` do pacote `web` e pode não emitir a
classe mesmo com a tela usando-a; o dev server não mostra isso, só o build revela.

## J. O que NÃO fazer

- Não introduzir fonte customizada — os dois produtos usam a pilha de sistema (`--font-ui`),
  zero webfont.
- Não introduzir biblioteca de componentes.
- Não criar pacote compartilhado entre produtos.
- Não escrever `dark:` em classe de tela — a cor resolve no token, nunca na classe.

## K. Página que preenche a altura (12/10/2026)

`usePageChrome({ fills: true })` (shell/PageChromeContext.tsx) é opção da própria tela, não do
shell. Com `fills: true`, o `PageViewport` (pages/AppShellLayout.tsx) deixa de rolar e passa a
ser `flex min-h-0 flex-1 flex-col` — quem rola, se algo rolar, é a própria tela por dentro. Os
filhos elásticos usam `min-h-0 flex-1` (o Calendário, pages/calendar/CalendarPage.tsx, é o
exemplo vivo). Sem `fills` (o padrão, hoje a maioria das telas), o `PageViewport` continua
`min-h-0 flex-1 overflow-y-auto` como sempre foi.

PROIBIDO `calc(100dvh - Npx)`, `zoom`/`scale` e `position: fixed` para uma tela "caber" na
altura — o mecanismo certo é `fills: true` + `min-h-0 flex-1` na cascata.

## L. Responsividade da barra de navegação (12/10/2026)

Abaixo de 1520px a navegação completa (shell/AppBar.tsx) desaparece e só sobra o botão "Abrir
menu", que abre a gaveta (shell/NavDrawer.tsx) com os mesmos itens. De 1520 a 1699px a barra
fica compacta (só ícone/avatar); a partir de 1700px ela volta inteira. A navegação completa
mede 942px — acrescentar item de menu ou aumentar fonte de item exige remedir essa largura
antes de decidir o corte.

Variante que "desliga" perde na cascata do Tailwind v4 quando combinada com outra faixa no
MESMO elemento (`min-[1520px]:max-[1699px]:hidden` colidiu com `sm:flex` em 12/10). O padrão
em que cada variante só LIGA evita a colisão: `sm:max-[1519px]:flex min-[1700px]:flex`.

## M. Estouro horizontal (12/10/2026)

Item de coluna flex com `mx-auto` precisa de `w-full` explícito — margem automática desliga o
esticamento (`flex-1`/`grow`) e o item passa a assumir a largura do próprio conteúdo. Foi a
causa do estouro horizontal de toda a tela de Administração em janela estreita; o conserto
está em pages/admin/AdminLayout.tsx: `mx-auto flex w-full min-w-0 flex-1 flex-col`.

Filho com `overflow-x-auto` só rola por dentro se TODOS os ancestrais flex/grid entre ele e o
contêiner com `overflow` tiverem `min-w-0` — sem isso, o item flex recusa encolher e o estouro
sobe pela árvore. Medir estouro no contêiner que de fato rola (`main > div`, o `PageViewport`),
nunca no `documentElement` — ele não estoura mesmo quando o conteúdo interno já ultrapassou a
viewport.

## N. Padrões novos de tela (12/10/2026)

- **Botão de editar de card** — `CardEditButton` (pages/companies/ui.tsx): só-ícone, área de
  clique 28×28 (`h-7 w-7`), `aria-label`/`title` explícitos, no slot `action` do `AccountCard`.
  Pedido do dono em 12/10: "inclua um pequeno botão nos cards de editar".
- **Visão rápida de entidade** — modal central, não gaveta lateral. `OpportunityQuickView`
  (pages/opportunities/OpportunityQuickView.tsx) é o exemplo: `max-w-[960px]`, grade de cards
  de mesma anatomia (`h-full` para igualar altura na mesma linha), rótulo `type-eyebrow` ACIMA
  do valor, "—" para campo vazio.
- **Grade de página do Meu Dia** — 12 colunas (`xl:col-span-12` por bloco), com os spans
  DERIVADOS dos blocos visíveis por `computeTodayGridSpans` (pages/today/ui.tsx), nunca fixos
  no `className` da tela.

---

## Status desta fase (Fase 1 — fundação)

Nenhuma tela foi tocada. Os tokens de cor de marca (`--brand-50`..`--brand-950`,
`--brand-action`/`-hover`/`-contrast`) e os de densidade/forma (`--radius-lg`,
`--control-height-field`, `--control-height-button`, `--font-size-base`, `--label-size`,
`--label-tracking`) foram **declarados e ainda não consumidos** em `tokens.css`/`styles.css`.
O consumo — trocar a classe de cada tela pelo vocabulário acima — entra fase a fase a partir
daqui.
