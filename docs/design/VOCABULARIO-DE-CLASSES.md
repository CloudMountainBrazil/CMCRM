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
bg-brand-action hover:bg-brand-action-hover text-brand-action-contrast rounded-lg font-semibold shadow-sm
```

Mais a altura: `h-10` (40px, decisão do dono — ver `--control-height-button` em `tokens.css`).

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

```
text-[11px] font-mono uppercase tracking-[0.05em] text-text-muted
```

Variante com fundo:

```
bg-neutral-100 text-text-muted px-1.5 py-0.5 rounded font-mono uppercase text-[11px]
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

Escala nomeada do Tailwind: `text-xs` (12) / `text-sm` (14) / `text-base` (16) / `text-lg` (18) /
`text-xl` (20) / `text-2xl` (24). Base 16px (`--font-size-base` em `tokens.css`).

**Proibido** introduzir pixel arbitrário novo do tipo `text-[13px]`. A única exceção autorizada
é o `text-[11px]` do rótulo mono do item F.

O número que justifica a proibição: o app tem hoje **1011** marcações de tamanho de fonte,
**653** delas em pixel arbitrário, concentradas em 13 valores (**303x** 11px, **136x** 12px,
**125x** 13px). Foi essa fuga de escala que tornou a migração cara.

E o fato que impede um falso aceite: **trocar o token global não alcança nenhuma dessas 653
ocorrências literais.** Quem disser "tipografia migrada" porque mudou `--font-size-base` está
errado — a migração real é tela a tela, trocando cada `text-[Npx]` pela escala nomeada.

## J. O que NÃO fazer

- Não introduzir fonte customizada — os dois produtos usam a pilha de sistema (`--font-ui`),
  zero webfont.
- Não introduzir biblioteca de componentes.
- Não criar pacote compartilhado entre produtos.
- Não escrever `dark:` em classe de tela — a cor resolve no token, nunca na classe.

---

## Status desta fase (Fase 1 — fundação)

Nenhuma tela foi tocada. Os tokens de cor de marca (`--brand-50`..`--brand-950`,
`--brand-action`/`-hover`/`-contrast`) e os de densidade/forma (`--radius-lg`,
`--control-height-field`, `--control-height-button`, `--font-size-base`, `--label-size`,
`--label-tracking`) foram **declarados e ainda não consumidos** em `tokens.css`/`styles.css`.
O consumo — trocar a classe de cada tela pelo vocabulário acima — entra fase a fase a partir
daqui.
