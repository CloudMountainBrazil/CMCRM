import { readFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * CMCRM-P3-004 (Fase 3, segurança — Alto): `vite preview` (o que `infra/dedicated/
 * Dockerfile.web` roda de verdade) não emitia NENHUM header de segurança — achado real
 * combinado com 2 outros fatores que juntos tornam isto Alto, não Médio: (1) o access/
 * refresh token OIDC vive em `sessionStorage` (`src/auth/oidc.ts`), acessível a qualquer
 * JS da própria origem; (2) `communications-shared.tsx` renderiza corpo de e-mail
 * EXTERNO (atacante controla o conteúdo) via `dangerouslySetInnerHTML` — sanitizado com
 * DOMPurify (bom), mas um bypass de DOMPurify sem CSP nem `frame-ancestors` vira
 * exfiltração direta de token + clickjacking sobre ações destrutivas do CRM, sem nenhum
 * controle compensatório. `default-src 'self'` é seguro para um build de produção do Vite
 * (sem scripts/estilos inline no HTML gerado — ver `index.html`, só o próprio bundle
 * hasheado); `connect-src` precisa incluir a origem real da API e do Keycloak (lidas do
 * `.env` do próprio ambiente via `loadEnv`, nunca hardcoded — origem muda por instalação).
 */
function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function buildSecurityHeaders(mode: string): Record<string, string> {
  const env = loadEnv(mode, process.cwd(), "");
  const connectSrc = ["'self'", originOf(env.VITE_API_BASE_URL), originOf(env.VITE_KEYCLOAK_URL)]
    .filter((origin): origin is string => Boolean(origin))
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
    // lado da API (COOP/CORP), relevantes aqui porque o token OIDC vive em
    // `sessionStorage` desta origem. HSTS é inofensivo sob HTTP puro (navegador ignora).
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-site",
  };
}

// HTTPS local opcional (VITE_DEV_HTTPS=true), NUNCA o padrão: a suíte e2e usa
// baseURL http://localhost:5173 fixo (playwright.config.ts) e não deve quebrar por causa
// disto. Só ativado manualmente quando é preciso testar via IP da rede local (não
// localhost) fora do host de dev — Web Crypto (`crypto.subtle`, usado pelo PKCE do login
// real) só funciona em contexto seguro (HTTPS, ou http://localhost/127.0.0.1 exatos, nunca
// um IP puro em HTTP). Certificado autoassinado em .certs/ (git-ignorado), gerado uma vez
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
  },
  // Só no `preview` (o que `infra/dedicated` roda de verdade) — o `server` (dev/HMR) usa
  // WebSocket/eval do próprio Vite para hot-reload, que exigiria relaxar a CSP a ponto de
  // esvaziá-la; a superfície real de produção é `preview`/build estático atrás de proxy.
  preview: {
    headers: buildSecurityHeaders(mode),
  },
  // `design-system` é consumido como pacote workspace linkado (`@fs/...`, código-fonte, não
  // pré-empacotado) — o crawler de dependências do Vite parte do próprio `apps/web` e só
  // descobre um import como `motion/react` (usado por `FunnelChart`, doc 12 §3 Fase 9) quando
  // esse código realmente é carregado em runtime. Isso dispara um *segundo* pass de
  // `optimizeDeps` (incremental, meio da sessão) que — achado real, não hipotético,
  // reproduzido via Playwright: "Invalid hook call"/"Cannot read properties of null (reading
  // 'useContext')" dentro de `useSpring`/`motion/react` ao abrir `/app/today` ou
  // `/app/reports` — produz uma segunda instância de React deduplicada de forma incorreta
  // (comportamento documentado do Vite para deps de pacotes linkados de monorepo:
  // https://vite.dev/guide/dep-pre-bundling, "linked dependency ... not discovered"). Listar
  // aqui força o pré-empacotamento no MESMO scan inicial (cold start), evitando o segundo
  // pass. `recharts`/`class-variance-authority` (pizza, Fase 10) entraram junto ao religar
  // `PieChart`/`ChartContainer` numa tela real (`/app/reports`, `ProposalsPanel`) — achado
  // real reproduzido ao validar esta fase: sem isto o `<Pie>` media largura correta mas
  // altura 0 (o `ResponsiveContainer` do recharts nunca terminava de montar sua lógica de
  // medição por ResizeObserver na 2ª instância de React duplicada), gráfico nunca aparecia,
  // só a legenda estática abaixo dele.
  optimizeDeps: {
    // `motion`/`recharts` não são dependências diretas de `apps/web` (só de `design-system`,
    // pacote workspace linkado) — a sintaxe `"pkgA > pkgB"` é o mecanismo real do Vite para
    // declarar uma dependência profunda de um pacote linkado
    // (https://vite.dev/guide/dep-pre-bundling, "Missing Dependencies"); `include:
    // ["motion/react"]`/`include: ["recharts"]` sozinhos falham a resolver ("Failed to
    // resolve dependency", confirmado ao testar) porque não existem em
    // apps/web/node_modules. `class-variance-authority` não precisa entrar aqui — não usa
    // hooks/contexto de React (é só uma função pura de composição de classes), não sofre a
    // duplicação de instância que afeta `motion`/`recharts`.
    include: ["design-system > motion/react", "design-system > recharts"],
  },
}));
