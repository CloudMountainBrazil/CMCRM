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
});
