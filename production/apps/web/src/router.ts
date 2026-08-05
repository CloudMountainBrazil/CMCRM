import { createRouter } from "@tanstack/react-router";
import { appRoute } from "./routes/app/shell.js";
import { callbackRoute } from "./routes/callback.js";
import { indexRoute } from "./routes/index.js";
import { loginRoute } from "./routes/login.js";
import { rootRoute } from "./routes/root.js";

const routeTree = rootRoute.addChildren([indexRoute, loginRoute, callbackRoute, appRoute]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
