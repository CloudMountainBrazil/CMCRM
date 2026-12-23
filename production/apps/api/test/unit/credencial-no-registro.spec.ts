import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Controller, Get, Module, Post } from "@nestjs/common";
import { APP_FILTER, NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import * as Sentry from "@sentry/node";
import { Logger } from "nestjs-pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { ObservabilityLoggerModule } from "../../src/observability/logger.module.js";
import { initSentry } from "../../src/observability/sentry.js";

/**
 * Credencial em claro no registro (22/12/2026): o que a API ESCREVE (linha de acesso, log de erro,
 * painel de erros) não pode carregar chave, cookie, token nem código. Cada valor abaixo é marcado e
 * procurado no texto que de fato saiu.
 */
const SEGREDOS = [
  "SEG-CODE-1111",
  "SEG-STATE-2222",
  "SEG-CAMINHO-3333",
  "SEG-PAIRKEY-4444",
  "SEG-COOKIE-5555",
  "SEG-BEARER-6666",
  "SEG-SENHA-7777",
  "SEG-ERRO-8888",
];

@Controller()
class RotasDeProva {
  @Get("auth/retorno")
  retorno() {
    return { ok: true };
  }
  @Post("integrations/webhooks/read-ai/:token")
  webhook() {
    return { ok: true };
  }
  @Post("estoura")
  estoura() {
    throw new Error(
      "falha ao chamar https://par.exemplo/api?token=SEG-ERRO-8888 com x-pair-key: SEG-ERRO-8888",
    );
  }
}

@Module({
  imports: [ObservabilityLoggerModule],
  controllers: [RotasDeProva],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
class AppDeProva {}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("credencial não vai para o registro", () => {
  let pasta: string;
  let app: NestFastifyApplication;
  let glitchtip: Server;
  let enviado = "";
  let log = "";

  beforeAll(async () => {
    pasta = mkdtempSync(join(tmpdir(), "registro-"));
    glitchtip = createServer((req, res) => {
      req.on("data", (c: Buffer) => (enviado += c.toString("utf8")));
      req.on("end", () => res.end("{}"));
    });
    await new Promise<void>((r) => glitchtip.listen(0, "127.0.0.1", r));
    const { port } = glitchtip.address() as { port: number };
    process.env.GLITCHTIP_DSN = `http://publica@127.0.0.1:${port}/1`;
    process.env.LOG_FILE_PATH = join(pasta, "api.log");
    process.env.NODE_ENV = "production";
    process.env.LOG_LEVEL = "info";
    initSentry();

    app = await NestFactory.create<NestFastifyApplication>(AppDeProva, new FastifyAdapter(), {
      bufferLogs: true,
    });
    app.useLogger(app.get(Logger));
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const headers = {
      "content-type": "application/json",
      "x-pair-key": "SEG-PAIRKEY-4444",
      cookie: "cmcrm_refresh=SEG-COOKIE-5555",
      authorization: "Bearer SEG-BEARER-6666",
    };
    await fetch(`${base}/auth/retorno?code=SEG-CODE-1111&state=SEG-STATE-2222`, { headers });
    await fetch(`${base}/nao-existe?code=SEG-CODE-1111`, { headers });
    await fetch(`${base}/integrations/webhooks/read-ai/SEG-CAMINHO-3333`, {
      method: "POST",
      headers,
      body: "{}",
    });
    await fetch(`${base}/estoura?state=SEG-STATE-2222`, {
      method: "POST",
      headers,
      body: JSON.stringify({ password: "SEG-SENHA-7777" }),
    });
    await Sentry.flush(5000);
    for (let i = 0; i < 50 && !log.includes("estoura"); i++) {
      await esperar(100);
      log = existsSync(join(pasta, "api.log")) ? readFileSync(join(pasta, "api.log"), "utf8") : "";
    }
    await esperar(500);
    log = readFileSync(join(pasta, "api.log"), "utf8");
  });

  afterAll(async () => {
    await app?.close();
    await Sentry.close(1000);
    glitchtip.close();
    rmSync(pasta, { recursive: true, force: true });
  });

  it("linha de acesso e log de erro saem sem nenhum segredo", () => {
    expect(log).toContain("/auth/retorno");
    expect(log).toContain("/estoura");
    expect(SEGREDOS.filter((s) => log.includes(s))).toEqual([]);
  });

  it("o evento enviado ao painel de erros sai sem nenhum segredo", () => {
    expect(enviado).toContain("falha ao chamar");
    expect(SEGREDOS.filter((s) => enviado.includes(s))).toEqual([]);
  });
});
