import { setupWorker } from "msw/browser";
import { handlers } from "./handlers";

/** Worker MSW para uso no navegador (Vite dev server / apps/web). */
export const worker = setupWorker(...handlers);
