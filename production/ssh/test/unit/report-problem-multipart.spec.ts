import { BadRequestException } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { describe, expect, it } from "vitest";
import { readFieldsAndUpload } from "../../src/modules/shared/multipart-upload.js";

/**
 * B4a, achado de segurança pós-lint: `description`/`pageUrl`/`context` do relato de problema
 * passaram de query string para CAMPOS do corpo multipart (`report-problem.controller.ts`) — a
 * query string vaza em log de acesso, log de proxy e histórico do navegador ANTES de a redação
 * de `redact-secrets` rodar dentro da aplicação. Estes testes provam `readFieldsAndUpload`
 * isolado (o controller depende do plugin `@fastify/multipart`, só registrado em `main.ts` —
 * mesmo obstáculo documentado em `opportunity-messaging.spec.ts` e
 * `documents-path-traversal.spec.ts` — por isso não sobe a rota via Supertest aqui).
 */

/** `tenantContext: null` cai no fallback de `platform_settings`; sem linha, usa o teto padrão. */
function dbComTetoPadrao(): Kysely<Database> {
  return {
    selectFrom: () => ({
      select: () => ({ executeTakeFirst: async () => undefined }),
    }),
  } as unknown as Kysely<Database>;
}

/** Fake mínimo de `FastifyRequest`: só `.parts()` importa para `readFieldsAndUpload`. */
function requestComPartes(partes: unknown[]): FastifyRequest {
  return {
    // `request.query` existe num Fastify de verdade — aqui simula um valor que TENTA vazar
    // pela URL, para provar que `readFieldsAndUpload` nunca olha para ele.
    query: { description: "vazou-pela-url" },
    parts: () =>
      (async function* () {
        for (const parte of partes) yield parte;
      })(),
  } as unknown as FastifyRequest;
}

function campoTexto(fieldname: string, value: string) {
  return { type: "field" as const, fieldname, value };
}

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function campoArquivo(filename: string, mimetype: string, data: Buffer) {
  return { type: "file" as const, filename, mimetype, toBuffer: async () => data };
}

describe("readFieldsAndUpload — texto vem do CORPO, nunca da query", () => {
  it("lê os campos do corpo multipart e ignora `request.query` mesmo quando ele tem o mesmo nome de campo", async () => {
    const request = requestComPartes([
      campoTexto("description", "descrição real, digitada no formulário"),
      campoTexto("pageUrl", "/app/deals/123"),
    ]);

    const { fields, upload } = await readFieldsAndUpload(
      request,
      dbComTetoPadrao(),
      null,
      ["description", "pageUrl", "context"] as const,
      "imagem",
    );

    expect(fields.description).toBe("descrição real, digitada no formulário");
    expect(fields.pageUrl).toBe("/app/deals/123");
    expect(fields.context).toBeUndefined();
    expect(upload).toBeUndefined();
  });

  it("anexo é OPCIONAL — sem parte de arquivo, `upload` fica undefined e os campos continuam lidos", async () => {
    const request = requestComPartes([campoTexto("description", "sem anexo")]);

    const { fields, upload } = await readFieldsAndUpload(
      request,
      dbComTetoPadrao(),
      null,
      ["description"] as const,
      "imagem",
    );

    expect(fields.description).toBe("sem anexo");
    expect(upload).toBeUndefined();
  });

  it("lê o arquivo junto dos campos, na mesma passada, qualquer que seja a ordem", async () => {
    const request = requestComPartes([
      campoArquivo("print.png", "image/png", PNG_BYTES),
      campoTexto("description", "anexei o print"),
    ]);

    const { fields, upload } = await readFieldsAndUpload(
      request,
      dbComTetoPadrao(),
      null,
      ["description"] as const,
      "imagem",
    );

    expect(fields.description).toBe("anexei o print");
    expect(upload).toEqual({
      fileName: "print.png",
      declaredMimeType: "image/png",
      data: PNG_BYTES,
    });
  });

  it("recusa um segundo arquivo — o máximo é 1", async () => {
    const request = requestComPartes([
      campoArquivo("a.png", "image/png", PNG_BYTES),
      campoArquivo("b.png", "image/png", PNG_BYTES),
    ]);

    await expect(
      readFieldsAndUpload(request, dbComTetoPadrao(), null, ["description"] as const, "imagem"),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("recusa arquivo fora da allowlist do perfil (mesma validação de `readUploads`)", async () => {
    const request = requestComPartes([
      campoArquivo("malware.exe", "application/x-msdownload", PNG_BYTES),
    ]);

    await expect(
      readFieldsAndUpload(request, dbComTetoPadrao(), null, ["description"] as const, "imagem"),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
