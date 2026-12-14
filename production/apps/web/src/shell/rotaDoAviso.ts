/**
 * CRM-VIDEO2 (D3): a rota que o servidor grava no aviso do sino é relativa ao app. Todas as páginas
 * internas do web moram sob `/app`; um aviso gravado como `/opportunities/<id>` (ou `/admin/users`)
 * cai em rota que não existe. Esta função devolve a rota certa, também para os avisos que já estão
 * gravados no banco assim (sem migration, a correção vale na leitura).
 */
const FORA_DO_APP = ["/login", "/setup", "/senha", "/auth"] as const;

export function rotaDoAviso(route: string): string {
  if (!route.startsWith("/")) return route;
  const caminho = route.split(/[?#]/)[0] ?? route;
  if (caminho === "/app" || caminho.startsWith("/app/")) return route;
  if (FORA_DO_APP.some((raiz) => caminho === raiz || caminho.startsWith(`${raiz}/`))) return route;
  return `/app${route}`;
}

/**
 * CMPCP item 3: o aviso de aceite da proposta (`?ganhar=1` na rota) pede ao vendedor que confirme
 * o ganho. Devolve o id da oportunidade quando é esse aviso; `null` nos demais.
 */
export function oportunidadeParaGanhar(route: string): string | null {
  const [caminho = "", consulta = ""] = (route.split("#")[0] ?? "").split("?");
  if (new URLSearchParams(consulta).get("ganhar") !== "1") return null;
  const m = /^(?:\/app)?\/opportunities\/([^/]+)$/.exec(caminho);
  return m ? (m[1] ?? null) : null;
}
