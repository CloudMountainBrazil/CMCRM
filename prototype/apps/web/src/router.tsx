import { createRouter } from "@tanstack/react-router";
import { indexRoute } from "./routes/index";
import { loginRoute } from "./routes/login";
import { rootRoute } from "./routes/root";
import { setupRouteTree } from "./routes/setup";
import { appRouteTree } from "./routes/app/tree";

/**
 * Roteamento code-based (sem `@tanstack/router-plugin`/geração de arquivos):
 * decisão local da Fase 4 — ~48 rotas quase todas em stub não justificam a
 * complexidade extra do plugin de codegen; `addChildren` explícito mantém a
 * árvore legível e sem passo de build adicional.
 *
 * Decisão nova (Fase 4, ver doc 08 item 18): como as rotas de `/app` e
 * `/app/admin` são geradas a partir de `APP_ROUTES`/`ADMIN_ROUTES` via
 * `.map()`, o TypeScript não preserva os literais de cada `path` (um array
 * gerado não é uma tupla), e o registro estrito de tipos do TanStack Router
 * (`declare module { interface Register }`) colapsava `to` de `Link`/
 * `navigate`/`redirect` para uma união quase vazia em vez das ~48 rotas
 * reais — um falso positivo do compilador, não um erro de roteamento (a
 * árvore em si resolve certo em runtime). Por isso este protótipo não
 * registra `Register`: `to` aceita `string` sem checagem literal em troca de
 * não precisar de codegen para ~48 rotas majoritariamente placeholder.
 * Reavaliar se/quando o protótipo adotar o plugin de codegen.
 *
 * `/setup/*` (Fase 5) virou uma rota-layout com filhas (`setupRouteTree`) em
 * vez de rotas soltas geradas por `.map()` (como na Fase 4): o wizard
 * precisa de um `SetupWizardProvider` compartilhado entre as 6 rotas.
 */
const routeTree = rootRoute.addChildren([indexRoute, loginRoute, setupRouteTree, appRouteTree]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });
