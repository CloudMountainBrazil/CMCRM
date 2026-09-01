import { createRoute, redirect } from "@tanstack/react-router";
import { TrocaDeSenhaPage } from "../pages/TrocaDeSenhaPage.js";
import { getActiveUser } from "../auth/sessao.js";
import { rootRoute } from "./root.js";

/**
 * `/senha` — F4 do doc 17. Fora de `/app` de propósito: quem chega aqui por troca obrigatória
 * ainda não pode entrar no app (o `JwtAuthGuard` recusa TUDO com `PASSWORD_CHANGE_REQUIRED`), e
 * pendurar esta rota debaixo do App Shell a colocaria atrás da própria porta que ela existe para
 * abrir.
 *
 * Exige sessão, porém: a troca de senha pede a senha atual e roda com o token que o login
 * devolveu. Sem sessão não há o que trocar — vai para `/login`.
 */
export const senhaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/senha",
  beforeLoad: async () => {
    const sessao = await getActiveUser();
    if (!sessao) throw redirect({ to: "/login" });
  },
  component: TrocaDeSenhaPage,
});
