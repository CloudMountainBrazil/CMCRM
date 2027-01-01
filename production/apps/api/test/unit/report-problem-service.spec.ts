import type { ConfigService } from "@nestjs/config";
import type { Kysely } from "kysely";
import type { Database, TenantContext } from "db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportProblemService } from "../../src/modules/report-problem/report-problem.service.js";

/**
 * B4a-testes, PEÇA 3 ("a rota") — o único ponto que aplica a redação (comentário da própria
 * service: "a rota não fala com o CMSaaS diretamente, de propósito, para não existir um segundo
 * caminho que esqueça de redigir"). HTTP fingido via `vi.stubGlobal("fetch", ...)` (mesmo padrão
 * de `vision-cnpj-extractor.spec.ts`) — o interesse aqui não é o HTTP em si (já coberto em
 * `report-problem-cmsaas-client.spec.ts`), é O QUE chega ao transporte e O QUE volta ao
 * navegador. Sem anexo nos dois testes: só uma chamada de rede (o relato), o de anexo já foi
 * provado à parte.
 */
function configComBaseUrl(): ConfigService {
  return { get: () => "https://saasmanager-01" } as unknown as ConfigService;
}

/** Sem linha nenhuma na tabela — o `undefined` que `resolveCmsaasApiKey` precisa ver para cair no fallback de `.env`. Extraída para não empilhar mais uma função no encadeamento de `dbSemCredencial` abaixo. */
async function semLinha(): Promise<undefined> {
  return undefined;
}

/** Fake mínimo de `Kysely` — `resolveCmsaasApiKey` não acha linha e cai no fallback de `.env`. */
function dbSemCredencial(): Kysely<Database> {
  return {
    selectFrom: () => ({
      select: () => ({
        where: () => ({ executeTakeFirst: semLinha }),
      }),
    }),
  } as unknown as Kysely<Database>;
}

function respostaRelatoOk(confirmationCode: string): Response {
  return new Response(JSON.stringify({ success: true, confirmation_code: confirmationCode }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}

const TENANT: TenantContext = { organizationId: "org-1", userId: "user-1", actorUserId: "user-1" };

describe("ReportProblemService.report", () => {
  const CHAVE_ORIGINAL = process.env.CMSAAS_INSTALLATION_API_KEY;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (CHAVE_ORIGINAL === undefined) delete process.env.CMSAAS_INSTALLATION_API_KEY;
    else process.env.CMSAAS_INSTALLATION_API_KEY = CHAVE_ORIGINAL;
  });

  it("o que sai para o transporte já passou pela redação — descrição e contexto", async () => {
    process.env.CMSAAS_INSTALLATION_API_KEY = "chave-de-teste";
    const fetchMock = vi.fn().mockResolvedValue(respostaRelatoOk("CONF-9"));
    vi.stubGlobal("fetch", fetchMock);

    const service = new ReportProblemService(dbSemCredencial(), configComBaseUrl());
    await service.report(TENANT, {
      description: "resposta trazia um cabeçalho com Bearer abc123xyz colado na mensagem",
      context: { lastErrorMessage: "ECONNREFUSED postgres://app:s3nh4@host:5432/db" },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const corpoEnviado = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(corpoEnviado.what_happened).toBe(
      "resposta trazia um cabeçalho com Bearer [REDACTED] colado na mensagem",
    );
    expect(corpoEnviado.diagnostic_context.lastErrorMessage).toBe(
      "ECONNREFUSED postgres://[REDACTED]",
    );
    expect(JSON.stringify(corpoEnviado)).not.toContain("s3nh4");
    expect(JSON.stringify(corpoEnviado)).not.toContain("abc123xyz");
    // A chave da instalação assina o cabeçalho, mas nunca viaja no CORPO.
    expect(JSON.stringify(corpoEnviado)).not.toContain("chave-de-teste");
  });

  it("a resposta ao navegador contém APENAS o código de confirmação — nenhum vestígio da chave ou de contexto interno", async () => {
    process.env.CMSAAS_INSTALLATION_API_KEY = "chave-de-teste";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respostaRelatoOk("CONF-10")));

    const service = new ReportProblemService(dbSemCredencial(), configComBaseUrl());
    const resposta = await service.report(TENANT, { description: "problema qualquer" });

    expect(resposta).toEqual({ confirmationCode: "CONF-10" });
    expect(Object.keys(resposta)).toEqual(["confirmationCode"]);
    expect(JSON.stringify(resposta)).not.toContain("chave-de-teste");
    expect(JSON.stringify(resposta)).not.toContain("org-1");
  });

  it("um `context` malicioso com organizationId/userId de OUTRA organização não sobrescreve a identidade do servidor (defeito crítico da revisão: o spread do cliente vinha DEPOIS)", async () => {
    process.env.CMSAAS_INSTALLATION_API_KEY = "chave-de-teste";
    const fetchMock = vi.fn().mockResolvedValue(respostaRelatoOk("CONF-11"));
    vi.stubGlobal("fetch", fetchMock);

    const service = new ReportProblemService(dbSemCredencial(), configComBaseUrl());
    await service.report(TENANT, {
      description: "problema qualquer",
      // Simula um cliente fora da UI (ex.: curl direto na rota) tentando assumir a identidade
      // de outra organização/usuário via `context` — o mesmo caminho que `JSON.parse` aceita
      // sem lista de chaves permitidas no controller.
      context: { organizationId: "org-B-ataque", userId: "user-invasor" },
    });

    const corpoEnviado = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(corpoEnviado.diagnostic_context.organizationId).toBe("org-1");
    expect(corpoEnviado.diagnostic_context.userId).toBe("user-1");
    expect(JSON.stringify(corpoEnviado)).not.toContain("org-B-ataque");
    expect(JSON.stringify(corpoEnviado)).not.toContain("user-invasor");
  });

  it("LOTE11: URL sai sem parâmetros, da página, do texto e do contexto", async () => {
    process.env.CMSAAS_INSTALLATION_API_KEY = "chave-de-teste";
    const fetchMock = vi.fn().mockResolvedValue(respostaRelatoOk("CONF-11"));
    vi.stubGlobal("fetch", fetchMock);

    const service = new ReportProblemService(dbSemCredencial(), configComBaseUrl());
    await service.report(TENANT, {
      description: "abri https://crm.exemplo/app/x?busca=fulano#aba e quebrou",
      pageUrl: "https://crm.exemplo/app/contatos?email=fulano%40exemplo.com#secao",
      context: { chamadas: ["GET http://api.exemplo/a?cpf=123"] },
    });

    const corpo = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(corpo.diagnostic_context.pageUrl).toBe("https://crm.exemplo/app/contatos");
    expect(corpo.what_happened).toBe("abri https://crm.exemplo/app/x e quebrou");
    expect(corpo.diagnostic_context.chamadas).toEqual(["GET http://api.exemplo/a"]);
    expect(JSON.stringify(corpo)).not.toContain("fulano");
  });

  it.each([
    ["descrição", { description: "x".repeat(5001) }],
    ["contexto", { description: "ok", context: { a: "x".repeat(10_001) } }],
    ["endereço", { description: "ok", pageUrl: `https://crm.exemplo/${"x".repeat(2001)}` }],
    [
      "anexo",
      {
        description: "ok",
        attachment: {
          fileName: "a.png",
          declaredMimeType: "image/png",
          data: Buffer.alloc(8 * 1024 * 1024 + 1),
        },
      },
    ],
  ])("LOTE11: %s acima do limite não sai da instalação", async (_nome, entrada) => {
    process.env.CMSAAS_INSTALLATION_API_KEY = "chave-de-teste";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const service = new ReportProblemService(dbSemCredencial(), configComBaseUrl());
    await expect(service.report(TENANT, entrada)).rejects.toThrow(/limite|passa/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
