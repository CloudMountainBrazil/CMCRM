import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// HTTPS local opcional (VITE_DEV_HTTPS=true), NUNCA o padrão: a suíte e2e usa
// baseURL http://localhost:5173 fixo (playwright.config.ts) e não deve quebrar por causa
// disto. Só ativado manualmente quando é preciso testar via IP da rede local (não
// localhost) fora do host de dev — Web Crypto (`crypto.subtle`, usado pelo PKCE do login
// real) só funciona em contexto seguro (HTTPS, ou http://localhost/127.0.0.1 exatos, nunca
// um IP puro em HTTP). Certificado autoassinado em .certs/ (git-ignorado), gerado uma vez
// via openssl com SAN para localhost/127.0.0.1/IP da rede.
const devHttps =
  process.env.VITE_DEV_HTTPS === "true"
    ? { cert: readFileSync(new URL("./.certs/dev-cert.pem", import.meta.url)), key: readFileSync(new URL("./.certs/dev-key.pem", import.meta.url)) }
    : undefined;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    ...(devHttps ? { https: devHttps, host: true } : {}),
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
  // pass. `recharts`/`class-variance-authority` (pizza, Fase 10) ainda não entram aqui —
  // `ChartContainer` só existe em Storybook hoje, decisão 9 do plano (§1.2, "isolado por
  // capacidade, nunca preventivo") — adicionar quando a Fase 10 religar a pizza numa tela real.
  optimizeDeps: {
    // `motion` não é dependência direta de `apps/web` (só de `design-system`, pacote
    // workspace linkado) — a sintaxe `"pkgA > pkgB"` é o mecanismo real do Vite para declarar
    // uma dependência profunda de um pacote linkado (https://vite.dev/guide/dep-pre-bundling,
    // "Missing Dependencies"); `include: ["motion/react"]` sozinho falha a resolver
    // ("Failed to resolve dependency", confirmado ao testar) porque não existe em
    // apps/web/node_modules.
    include: ["design-system > motion/react"],
  },
});
