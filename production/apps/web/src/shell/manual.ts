/**
 * Manual do CMCRM (`production/manuais/`), gerado no build para `/manuais/`. Há uma edição para a
 * instalação com a integração Pre-Sales (CMPCP) e outra sem. Os links não dependem de variável de
 * ambiente: o manual vai dentro da imagem do web.
 */
export type Manual = "usuario" | "administracao";

/** Telas que já têm seção no manual. `manual.test.ts` exige que a âncora exista no `.md`. */
export const SECOES_POR_TELA: { rota: string; manual: Manual; ancora: string }[] = [
  { rota: "/app/tasks", manual: "usuario", ancora: "tela-tarefas" },
  { rota: "/app/admin/users", manual: "administracao", ancora: "tela-usuarios" },
  { rota: "/app/admin/teams", manual: "administracao", ancora: "tela-usuarios" },
];

export function urlDoManual(manual: Manual, comCmpcp: boolean, ancora?: string): string {
  const pagina = `/manuais/manual-${manual}${comCmpcp ? "-com-cmpcp" : ""}.html`;
  return ancora ? `${pagina}#${ancora}` : pagina;
}

/** "Ajuda desta tela": a seção da tela atual; sem seção, o índice do manual da área. */
export function ajudaDaTela(pathname: string, comCmpcp: boolean): string {
  const secao = SECOES_POR_TELA.find(
    ({ rota }) => pathname === rota || pathname.startsWith(`${rota}/`),
  );
  if (secao) return urlDoManual(secao.manual, comCmpcp, secao.ancora);
  return urlDoManual(pathname.startsWith("/app/admin") ? "administracao" : "usuario", comCmpcp);
}
