import { createRoute } from "@tanstack/react-router";
import { RetornoCmiamPage } from "../pages/RetornoCmiamPage.js";
import { rootRoute } from "./root.js";

/** `/auth/cmiam/retorno` — retorno do login único. Sem `beforeLoad`: ainda não há sessão aqui. */
export const retornoCmiamRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/auth/cmiam/retorno",
  component: RetornoCmiamPage,
});
