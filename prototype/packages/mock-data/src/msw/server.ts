import { setupServer } from "msw/node";
import { handlers } from "./handlers";

/** Servidor MSW para uso em testes (Vitest, Node). */
export const server = setupServer(...handlers);
