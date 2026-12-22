/**
 * Endereço da API, derivado da rota por onde a pessoa chegou ao produto.
 *
 * Fase 13 — o Keycloak passou a responder pelo IP da rede, pelo IP do Tailscale e pelo nome do
 * Tailscale ("isso não pode ser um limitador", pedido do dono em 30/08/2026), e o front passou
 * a acompanhar. Faltava a API: com `VITE_API_BASE_URL` fixo em `https://192.168.3.197:3000/api`,
 * quem abrisse o CMCRM pelo Tailscale carregava a tela e travava na primeira chamada, barrado
 * pelo CORS — a origem era o nome do Tailscale, e a API só autorizava a da LAN.
 *
 * A regra é a mesma que `auth/oidc.ts` usava antes da F4: trocar SÓ o hostname, preservando protocolo, porta
 * e caminho do valor configurado. A API escuta numa porta própria (3000) sob o caminho `/api`,
 * e nada disso muda com a rota. Isto só vale para valor configurado como URL ABSOLUTA — o caso
 * de desenvolvimento, onde a API mora numa porta diferente da do front e o navegador não tem
 * como adivinhar qual.
 *
 * Achado real na demo de 23/09/2026 (Playwright contra a instalação, console do navegador):
 * `VITE_API_BASE_URL` de instalação vinha `http://localhost/api` (porta padrão, sem porta
 * própria — API e front na MESMA origem, atrás do proxy de `infra/dedicated`). A regra acima
 * preservava o `http://` do valor configurado mesmo com a página aberta em `https://`, e o CSP
 * (`40-cmcrm-nginx.sh`) só libera `connect-src` para a origem exata — o Chrome bloqueia ANTES de
 * qualquer requisição sair, sem `requestfailed` nem resposta, só o aviso de CSP no console.
 * `upgrade-insecure-requests` não resolve: o Chrome avalia `connect-src` contra a URL original
 * em `http://`, antes de promover o esquema.
 *
 * Conserto: valor configurado como caminho RELATIVO (`/api`, o novo default de
 * `infra/dedicated/build.sh`) passa direto, sem tocar em `window.location` — o navegador
 * resolve contra a própria página e herda esquema, host e porta automaticamente, para
 * qualquer instalação, em HTTP ou HTTPS, sem configuração por cliente. A troca de hostname
 * acima continua existindo só para quando alguém configura uma URL absoluta de propósito
 * (o caso de desenvolvimento, API numa porta própria).
 *
 * Do outro lado, `WEB_ORIGIN` (apps/api/.env) lista as origens que a API aceita — as duas
 * pontas precisam conhecer as mesmas rotas, e é por isso que as duas listas mudam juntas.
 *
 * Se `VITE_API_BASE_URL` não for caminho relativo nem URL válida, o valor configurado vale
 * como está: uma configuração errada deve falhar de forma visível, não ser remendada em
 * silêncio aqui.
 */
export const API_BASE_URL: string = (() => {
  const configurada = import.meta.env.VITE_API_BASE_URL as string;
  if (configurada?.startsWith("/")) {
    return configurada.replace(/\/$/, "");
  }
  try {
    const url = new URL(configurada);
    url.hostname = window.location.hostname;
    return url.toString().replace(/\/$/, "");
  } catch {
    return configurada;
  }
})();
