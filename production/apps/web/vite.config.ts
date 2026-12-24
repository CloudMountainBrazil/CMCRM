import { readFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Fase 13 — os hostnames por onde este produto é alcançado: IP da rede, IP do Tailscale e nome
 * do Tailscale ("isso não pode ser um limitador", pedido do dono em 30/08/2026).
 *
 * Ficam numa variável de ambiente, e não escritos aqui, porque mudam por instalação — o mesmo
 * motivo pelo qual `connectSrc` já lia as origens do `.env` em vez de embuti-las.
 */
function hostsAlternativos(env: Record<string, string>): string[] {
  return (env.VITE_HOSTS_ALTERNATIVOS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
}

// HTTPS local opcional (VITE_DEV_HTTPS=true), NUNCA o padrão: a suíte e2e usa
// baseURL http://localhost:5173 fixo (playwright.config.ts) e não deve quebrar por causa
// disto. Só ativado manualmente quando é preciso testar via IP da rede local (não
// localhost) fora do host de dev — Web Crypto (`crypto.subtle`) só funciona em contexto
// seguro (HTTPS, ou http://localhost/127.0.0.1 exatos, nunca um IP puro em HTTP).
// Certificado autoassinado em .certs/ (git-ignorado), gerado uma vez
// via openssl com SAN para localhost/127.0.0.1/IP da rede.
const devHttps =
  process.env.VITE_DEV_HTTPS === "true"
    ? {
        cert: readFileSync(new URL("./.certs/dev-cert.pem", import.meta.url)),
        key: readFileSync(new URL("./.certs/dev-key.pem", import.meta.url)),
      }
    : undefined;

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    ...(devHttps ? { https: devHttps, host: true } : {}),
    /**
     * Fase 13 — sem isto o Vite recusa qualquer Host que não seja localhost, como proteção
     * contra DNS rebinding. Achado real ao abrir o CMCRM pelo nome do Tailscale: a página
     * carregava e o login funcionava, mas o WebSocket do hot-reload levava 400 no handshake e
     * o console enchia de "[vite] failed to connect to websocket" — quem desenvolvesse por
     * essa rota perdia o recarregamento automático, sem entender por quê.
     *
     * A lista é explícita, nunca `true`: liberar qualquer host devolveria exatamente a
     * proteção que o Vite existe para dar.
     */
    allowedHosts: hostsAlternativos(loadEnv(mode, process.cwd(), "")),
    /**
     * F3 do CMIaM, bloco F — ORIGEM ÚNICA EM DESENVOLVIMENTO.
     *
     * O `__Host-cmiam_tx` (cookie do login único) exige HTTPS e que front e API respondam na MESMA
     * origem; até aqui, em dev, o front vivia em `:5173` e a API em `:3000`, com CORS por
     * `WEB_ORIGIN`. Agora o Vite repassa `/api` à API, e `VITE_API_BASE_URL=/api` (caminho relativo,
     * que `api/base-url.ts` já aceitava) faz o navegador falar só com `:5173` — o mesmo desenho do
     * `proxy` nginx da instalação. `WEB_ORIGIN` continua valendo para quem ainda chama a API por URL
     * absoluta (outros modos, e2e antigo).
     *
     * `xfwd` acrescenta `X-Forwarded-For` com o cliente real, igual ao nginx; a API só o aceita se
     * `127.0.0.1` estiver em `TRUSTED_PROXIES` (ver `apps/api/.env.example`). `secure: false` porque
     * a API de dev, com `API_DEV_HTTPS=true`, usa certificado autoassinado. O alvo acompanha
     * `VITE_DEV_HTTPS` e pode ser trocado por `VITE_DEV_API_TARGET`.
     */
    proxy: {
      "/api": {
        target:
          process.env.VITE_DEV_API_TARGET ?? `${devHttps ? "https" : "http"}://127.0.0.1:3000`,
        changeOrigin: false,
        secure: false,
        xfwd: true,
      },
    },
  },
  // Sem bloco `preview`: a instalação serve o `dist` por nginx. Cabeçalhos (CSP inclusive),
  // checagem de Host e fallback da SPA moram em infra/dedicated/web-nginx/40-cmcrm-nginx.sh.
  // Até a Fase 4 (etapa B), `design-system` era consumido como pacote workspace linkado
  // (`@fs/...`, código-fonte, não pré-empacotado) — o crawler de dependências do Vite parte do
  // próprio `apps/web` e só descobria um import como `motion/react` (usado por `FunnelChart`,
  // doc 12 §3 Fase 9) quando esse código realmente era carregado em runtime. Isso disparava um
  // *segundo* pass de `optimizeDeps` (incremental, meio da sessão) que — achado real, não
  // hipotético, reproduzido via Playwright: "Invalid hook call"/"Cannot read properties of
  // null (reading 'useContext')" dentro de `useSpring`/`motion/react` ao abrir `/app/today` ou
  // `/app/reports` — produzia uma segunda instância de React deduplicada de forma incorreta
  // (comportamento documentado do Vite para deps de pacotes linkados de monorepo:
  // https://vite.dev/guide/dep-pre-bundling, "linked dependency ... not discovered"). Listar
  // aqui forçava o pré-empacotamento no MESMO scan inicial (cold start), evitando o segundo
  // pass. `recharts`/`class-variance-authority` (pizza, Fase 10) entraram junto ao religar
  // `PieChart`/`ChartContainer` numa tela real (`/app/reports`, `ProposalsPanel`) — achado
  // real reproduzido ao validar aquela fase: sem isto o `<Pie>` media largura correta mas
  // altura 0 (o `ResponsiveContainer` do recharts nunca terminava de montar sua lógica de
  // medição por ResizeObserver na 2ª instância de React duplicada), gráfico nunca aparecia,
  // só a legenda estática abaixo dele.
  //
  // Fase 4 (etapa B, dono 10/10/2026): o pacote `design-system` saiu do app (`shell/Topbar.tsx`,
  // seu único consumidor, foi apagado) — não há mais pacote linkado nem `motion/react` para
  // duplicar instância de React, e `motion` nem é importado em `apps/web/src`. `recharts`
  // agora é dependência DIRETA de `apps/web` (`package.json`), então a sintaxe de dependência
  // profunda de pacote linkado (`"pkgA > pkgB"`) deixa de valer — `include: ["recharts"]` por
  // si só resolve. O comentário acima fica porque é o relato do defeito que motivou este
  // include: sem ele, alguém no futuro vê `optimizeDeps` com uma entrada "redundante" (recharts
  // já é dependência direta, por que pré-empacotar?) e remove — e o `<Pie>` volta a medir
  // altura 0 silenciosamente.
  optimizeDeps: {
    include: ["recharts"],
  },
}));
