import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  sendCmsaasBugReport,
  type ScreenshotAttachment,
} from "../../src/modules/report-problem/cmsaas-bug-report.client.js";

/** Chave FICTÍCIA de teste — nunca a chave real da instalação. */
const OPTS = { baseUrl: "https://saasmanager-01", apiKey: "chave-de-teste" };

/** 8 bytes de assinatura PNG reais — o que `detectScreenshotMimeType` procura. */
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function anexoPng(): ScreenshotAttachment {
  return { fileName: "print.png", declaredMimeType: "image/png", data: PNG_BYTES };
}

function respostaAnexoOk(reference: string): Response {
  return new Response(JSON.stringify({ success: true, reference }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}

function respostaRelatoOk(confirmationCode: string): Response {
  return new Response(JSON.stringify({ success: true, confirmation_code: confirmationCode }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}

describe("sendCmsaasBugReport — cliente da ingestão do CMSaaS (B4a, PEÇA 2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("o anexo é enviado ANTES do relato", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respostaAnexoOk("ref-abc"))
      .mockResolvedValueOnce(respostaRelatoOk("CONF-1"));
    vi.stubGlobal("fetch", fetchMock);

    await sendCmsaasBugReport(OPTS, {
      description: "descrição já redigida",
      attachment: anexoPng(),
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/diagnostics/v1/attachments");
    expect(String(fetchMock.mock.calls[1][0])).toContain("/api/diagnostics/v1/bug-reports");
  });

  it("o `reference` devolvido pelo anexo entra em `screenshot_reference` do relato", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respostaAnexoOk("ref-xyz-789"))
      .mockResolvedValueOnce(respostaRelatoOk("CONF-2"));
    vi.stubGlobal("fetch", fetchMock);

    const resultado = await sendCmsaasBugReport(OPTS, {
      description: "descrição já redigida",
      attachment: anexoPng(),
    });

    expect(resultado).toEqual({ ok: true, confirmationCode: "CONF-2" });
    const corpoDoRelato = JSON.parse(String(fetchMock.mock.calls[1][1].body));
    // Contrato de nomes: `CreateBugReportSchema` do CMSaaS (`server/routes/bugReports.ts`, retrato de 31/12/2026).
    const doCmsaas = [
      "title",
      "what_happened",
      "expected_behavior",
      "steps_to_reproduce",
      "reported_severity",
      "route",
      "sanitized_url",
      "application_version",
      "build_identifier",
      "session_id",
      "correlation_id",
      "reporter_user_id_hash",
      "reporter_name",
      "reporter_email",
      "screenshot_reference",
      "diagnostic_context",
    ];
    expect(Object.keys(corpoDoRelato).filter((campo) => !doCmsaas.includes(campo))).toEqual([]);
    expect(corpoDoRelato).toMatchObject({
      title: "descrição já redigida",
      what_happened: "descrição já redigida",
    });
    expect(Object.values(corpoDoRelato)).not.toContain(null);
    expect(corpoDoRelato.screenshot_reference).toBe("ref-xyz-789");
  });

  it("os três cabeçalhos são montados e a assinatura é o HMAC-SHA256 do material certo, nas duas chamadas", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respostaAnexoOk("ref-abc"))
      .mockResolvedValueOnce(respostaRelatoOk("CONF-3"));
    vi.stubGlobal("fetch", fetchMock);

    await sendCmsaasBugReport(OPTS, {
      description: "descrição já redigida",
      attachment: anexoPng(),
    });

    // Chamada 1 (anexo): material = `${timestamp}.${sha256 hex do arquivo}`.
    const headersAnexo = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headersAnexo.Authorization).toBe(`Bearer ${OPTS.apiKey}`);
    expect(headersAnexo["X-Diagnostics-Timestamp"]).toMatch(/^\d+$/);
    const hashDoArquivo = createHash("sha256").update(PNG_BYTES).digest("hex");
    const materialAnexo = `${headersAnexo["X-Diagnostics-Timestamp"]}.${hashDoArquivo}`;
    expect(headersAnexo["X-Signature"]).toBe(
      createHmac("sha256", OPTS.apiKey).update(materialAnexo).digest("hex"),
    );

    // Chamada 2 (relato): material = `${timestamp}.${corpo}`, corpo = a STRING exata enviada.
    const headersRelato = fetchMock.mock.calls[1][1].headers as Record<string, string>;
    const corpoEnviado = String(fetchMock.mock.calls[1][1].body);
    const materialRelato = `${headersRelato["X-Diagnostics-Timestamp"]}.${corpoEnviado}`;
    expect(headersRelato["X-Signature"]).toBe(
      createHmac("sha256", OPTS.apiKey).update(materialRelato).digest("hex"),
    );
  });

  it("mimetype fora da allowlist é recusado ANTES de sair da instalação — sem chamada de rede", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const anexoInvalido: ScreenshotAttachment = {
      fileName: "arquivo.pdf",
      declaredMimeType: "application/pdf",
      data: Buffer.from("%PDF-1.4 não é imagem nenhuma"),
    };
    const resultado = await sendCmsaasBugReport(OPTS, {
      description: "descrição já redigida",
      attachment: anexoInvalido,
    });

    expect(resultado).toEqual({
      ok: false,
      httpStatus: 400,
      message: "anexo do relato precisa ser PNG, JPEG ou WebP (recebido: application/pdf)",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("magic bytes divergentes do mimetype declarado (spoofing) também são recusados sem chamada de rede", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const anexoSpoofed: ScreenshotAttachment = {
      fileName: "print.png",
      declaredMimeType: "image/png",
      // Magic bytes reais de JPEG, declarado como PNG.
      data: Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0]),
    };
    const resultado = await sendCmsaasBugReport(OPTS, {
      description: "descrição já redigida",
      attachment: anexoSpoofed,
    });

    expect(resultado.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
