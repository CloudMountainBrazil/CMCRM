import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

/**
 * Catálogo dos padrões de composição (doc 19 Fase 0).
 *
 * Rota autenticada mas **deliberadamente fora do menu**: é uma referência de engenharia e de
 * design, não uma tela de negócio. Ficar no menu principal a colocaria na mesma hierarquia de
 * Empresas e Oportunidades para o usuário final, e ainda mudaria a contagem de itens de
 * navegação que `navigation-and-responsiveness.spec.ts` verifica. Chega-se a ela pela URL.
 */
// Os dados de exemplo não vão para a imagem de produção: fora do DEV nem o `import` existe.
const LazyPatternsCatalogPage = import.meta.env.DEV
  ? lazyRouteComponent(
      () => import("../../../pages/patterns/PatternsCatalogPage.js"),
      "PatternsCatalogPage",
    )
  : undefined;

export const patternsCatalogRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/patterns",
  component: LazyPatternsCatalogPage,
});
