import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Achado real na demo de 23/09/2026 (Playwright contra a instalação, console do navegador):
 * com `VITE_API_BASE_URL` absoluto (`http://localhost/api`), a página aberta em `https://`
 * montava a chamada da API em `http://` — o CSP (`connect-src`) bloqueava a requisição antes
 * de ela sair, sem `requestfailed` nem resposta, só o aviso no console. Em desenvolvimento
 * isto nunca aparece: sempre `localhost` em HTTP, os dois lados combinando por acidente — é
 * o mesmo padrão das 4 falhas que a instalação de 19/09 revelou neste produto, só aparece
 * fora do ambiente de desenvolvimento.
 *
 * Estes testes não dependem de navegador real nem de TLS de verdade — provam a invariante
 * por construção: caminho relativo não carrega esquema nenhum, então, resolvido contra
 * QUALQUER página (HTTP ou HTTPS), herda o esquema dela.
 */
describe("API_BASE_URL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("caminho relativo herda o esquema de QUALQUER página, HTTP ou HTTPS", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "/api");
    const { API_BASE_URL } = await import("./base-url.js");

    expect(new URL(API_BASE_URL, "https://cliente.exemplo.com.br/app").protocol).toBe("https:");
    expect(new URL(API_BASE_URL, "http://localhost:4273/app").protocol).toBe("http:");
  });

  it("caminho relativo não carrega esquema, host ou porta embutidos", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "/api");
    const { API_BASE_URL } = await import("./base-url.js");

    expect(API_BASE_URL).toBe("/api");
  });

  it("URL absoluta (caso de desenvolvimento, API em porta própria) troca só o hostname", async () => {
    // Fase 13: dev configura a API numa porta própria (3000), diferente da do front — aqui
    // continua precisando de URL absoluta, e só o hostname muda para o da página atual
    // (jsdom default: localhost), preservando protocolo/porta/caminho configurados.
    vi.stubEnv("VITE_API_BASE_URL", "https://192.168.3.197:3000/api");
    const { API_BASE_URL } = await import("./base-url.js");

    expect(API_BASE_URL).toBe("https://localhost:3000/api");
  });
});
