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
 * e nada disso muda com a rota.
 *
 * Do outro lado, `WEB_ORIGIN` (apps/api/.env) lista as origens que a API aceita — as duas
 * pontas precisam conhecer as mesmas rotas, e é por isso que as duas listas mudam juntas.
 *
 * Se `VITE_API_BASE_URL` não for uma URL válida, o valor configurado vale como está: uma
 * configuração errada deve falhar de forma visível, não ser remendada em silêncio aqui.
 */
export const API_BASE_URL: string = (() => {
  const configurada = import.meta.env.VITE_API_BASE_URL as string;
  try {
    const url = new URL(configurada);
    url.hostname = window.location.hostname;
    return url.toString().replace(/\/$/, "");
  } catch {
    return configurada;
  }
})();
