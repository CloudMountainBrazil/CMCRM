import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * CMCRM-P3-004 (Fase 3, segurança — Alto): `vite preview` (o que `infra/dedicated/
 * Dockerfile.web` roda de verdade) não emitia NENHUM header de segurança — achado real
 * combinado com 2 outros fatores que juntos tornam isto Alto, não Médio: (1) o token de
 * sessão vive no armazenamento do navegador, acessível a qualquer JS da própria origem; (2) `communications-shared.tsx` renderiza corpo de e-mail
 * EXTERNO (atacante controla o conteúdo) via `dangerouslySetInnerHTML` — sanitizado com
 * DOMPurify (bom), mas um bypass de DOMPurify sem CSP nem `frame-ancestors` vira
 * exfiltração direta de token + clickjacking sobre ações destrutivas do CRM, sem nenhum
 * controle compensatório. `default-src 'self'` é seguro para um build de produção do Vite
 * (sem scripts/estilos inline no HTML gerado — ver `index.html`, só o próprio bundle
 * hasheado); `connect-src` precisa incluir a origem real da API (lida do `.env` do próprio
 * ambiente via `loadEnv`, nunca hardcoded — origem muda por instalação).
 *
 * F5 do doc 17 (01/09/2026): a origem do Keycloak saiu daqui. Ela entrava por
 * `VITE_KEYCLOAK_URL`, e a variável foi removida do ambiente na mesma fase — este `connect-src`
 * já ficaria estrito sozinho, sem um segundo deploy sincronizado, que era exatamente o desenho.
 * A linha sai junto porque uma variável que nada mais define é código morto que volta a ligar
 * sozinho se alguém a redefinir por engano.
 */
function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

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

/**
 * Uma origem por rota: o front deriva o endereço da API trocando o hostname pelo da rota atual
 * (`src/api/base-url.ts`), então a CSP precisa autorizar TODAS as combinações — senão o produto
 * carrega pela rota nova e o navegador barra a primeira chamada, com a CSP dizendo não em
 * silêncio no console.
 */
function origensPorRota(base: string | undefined, hosts: string[]): string[] {
  const origem = originOf(base);
  if (!origem) return [];
  const todas = [origem];
  for (const h of hosts) {
    try {
      const u = new URL(origem);
      u.hostname = h;
      todas.push(u.origin);
    } catch {
      // hostname inválido na lista: ignorado de propósito, a origem base continua valendo
    }
  }
  return todas;
}

function buildSecurityHeaders(mode: string): Record<string, string> {
  const env = loadEnv(mode, process.cwd(), "");
  const hosts = hostsAlternativos(env);
  const connectSrc = ["'self'", ...origensPorRota(env.VITE_API_BASE_URL, hosts)]
    .filter((origin, i, todas) => Boolean(origin) && todas.indexOf(origin) === i)
    .join(" ");
  const csp = [
    "default-src 'self'",
    `connect-src ${connectSrc}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return {
    "Content-Security-Policy": csp,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    // Achados Baixos do ZAP baseline (Fase 3): HSTS/Permissions-Policy/COOP/CORP
    // ausentes na origem que hospeda o SPA -- mesmos valores já usados pelo helmet do
    // lado da API (COOP/CORP), relevantes aqui porque o token de sessão vive no
    // armazenamento desta origem. HSTS é inofensivo sob HTTP puro (navegador ignora).
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-site",
  };
}

/**
 * F3 do CMIaM, M3-1 — `Referrer-Policy: no-referrer` por CABEÇALHO em `/auth/cmiam/retorno`.
 *
 * Essa página recebe `code` e `state` na query (doc 01 §3.2). O `<meta name="referrer">` que
 * `RetornoCmiamPage` acrescenta só vale DEPOIS de o React montar; o cabeçalho vale desde a primeira
 * resposta e cobre a janela em que o navegador ainda carrega o bundle. O resto do site continua com
 * `strict-origin-when-cross-origin` (`buildSecurityHeaders`).
 *
 * Um plugin, e não `preview.headers`, porque o cabeçalho é por CAMINHO. Troca o valor na hora do
 * `writeHead`, depois de qualquer `setHeader` do preview ou do dev server, para ser sempre o último.
 * Vale para `vite` e `vite preview` (o `infra/dedicated` roda este último).
 */
const CAMINHO_DO_RETORNO_CMIAM = "/auth/cmiam/retorno";

function referrerPolicyDoRetornoCmiam(): Plugin {
  type Servidor = {
    middlewares: {
      use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
    };
  };
  const instalar = (servidor: Servidor) => {
    servidor.middlewares.use((req, res, next) => {
      const caminho = String(req.url ?? "").split("?")[0];
      if (caminho === CAMINHO_DO_RETORNO_CMIAM) {
        const escreverCabecalho = res.writeHead.bind(res);
        res.writeHead = ((...args: Parameters<typeof res.writeHead>) => {
          res.setHeader("Referrer-Policy", "no-referrer");
          return escreverCabecalho(...args);
        }) as typeof res.writeHead;
      }
      next();
    });
  };
  return {
    name: "cmcrm-cmiam-retorno-referrer-policy",
    configureServer: (servidor) => instalar(servidor),
    configurePreviewServer: (servidor) => instalar(servidor),
  };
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
  plugins: [react(), tailwindcss(), referrerPolicyDoRetornoCmiam()],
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
  // Só no `preview` (o que `infra/dedicated` roda de verdade) — o `server` (dev/HMR) usa
  // WebSocket/eval do próprio Vite para hot-reload, que exigiria relaxar a CSP a ponto de
  // esvaziá-la; a superfície real de produção é `preview`/build estático atrás de proxy.
  preview: {
    headers: buildSecurityHeaders(mode),
    // `vite preview` tem a MESMA checagem de Host que o `server` (ver comentario em
    // `server.allowedHosts` acima) mas uma allowlist propria -- faltava aqui, e e o
    // preview quem o compose de infra/dedicated roda de verdade. Achado real 27/10/2026
    // (MANUT-20261022): acesso pelo nome do Tailscale devolvia 403 "Blocked request"
    // mesmo com o host local funcionando, porque so o Host literal default (localhost)
    // era aceito.
    allowedHosts: hostsAlternativos(loadEnv(mode, process.cwd(), "")),
  },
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
