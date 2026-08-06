import { createRoute } from "@tanstack/react-router";
import { ProductsPage } from "../../../pages/products/ProductsPage.js";
import { appRoute } from "../shell.js";

export const productsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/products",
  component: ProductsPage,
});
