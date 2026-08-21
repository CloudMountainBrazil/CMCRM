import { twMerge } from "tailwind-merge";

/*
 * Join simples (Fase 0-14) resolvia conflitos de utilitário Tailwind pela
 * ordem imprevisível do stylesheet gerado, não pela ordem dos argumentos —
 * um className de override (ex.: `w-44` passado por uma página) podia
 * perder para a classe base do componente (ex.: `w-full` no Select),
 * causando bug de layout real (combos sobrepostos em TasksPage e outras 8
 * páginas, achado na Fase 15). `twMerge` resolve o conflito pela ordem dos
 * argumentos (o último vence), que é o comportamento que os componentes já
 * assumiam ao aceitar `className` como override.
 */
export function cx(...classes: Array<string | false | null | undefined>): string {
  return twMerge(classes.filter(Boolean).join(" "));
}
