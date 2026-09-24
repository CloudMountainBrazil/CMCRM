import { UnprocessableEntityException } from "@nestjs/common";
import { afterEach, describe, expect, it } from "vitest";
import { enderecoDeRetorno } from "../../src/modules/presales/presales.service.js";

/**
 * Achado real (23/09/2026, na demonstração): `WEB_ORIGIN` é lista (CORS aceita várias origens,
 * `main.ts`), mas o fallback de `enderecoDeRetorno()` usava a string INTEIRA como se fosse uma
 * única URL. Com uma origem só isso funcionava por acidente; com duas — configuração normal e
 * documentada — o PreSales gravou "origemA,origemB/api/..." como endereço de retorno e descartou
 * 12 eventos de proposta em silêncio, de forma assíncrona, sem que o CMCRM percebesse.
 */
describe("enderecoDeRetorno() — endereço de retorno do PreSales (F3)", () => {
  const CHAVES = ["CRM_PUBLIC_BASE_URL", "WEB_ORIGIN"] as const;
  const originais = Object.fromEntries(CHAVES.map((k) => [k, process.env[k]]));

  afterEach(() => {
    for (const k of CHAVES) {
      if (originais[k] === undefined) delete process.env[k];
      else process.env[k] = originais[k];
    }
  });

  it("cenário exato da demonstração: WEB_ORIGIN com 3 origens separadas por vírgula e CRM_PUBLIC_BASE_URL ausente — usa só a PRIMEIRA, e o resultado é uma URL única e válida", () => {
    delete process.env.CRM_PUBLIC_BASE_URL;
    process.env.WEB_ORIGIN =
      "https://cmcrm-demo-01.tail7af88b.ts.net,http://192.168.3.190,http://100.69.18.75";

    const resultado = enderecoDeRetorno();

    expect(resultado).toBe("https://cmcrm-demo-01.tail7af88b.ts.net/api/external/presales/v1");
    // A antiga falha: a vírgula viajando dentro do host, quebrando a resolução de DNS do outro lado.
    expect(resultado).not.toContain(",");
    expect(() => new URL(resultado)).not.toThrow();
  });

  it("CRM_PUBLIC_BASE_URL declarada tem prioridade sobre WEB_ORIGIN, mesmo com WEB_ORIGIN em lista", () => {
    process.env.CRM_PUBLIC_BASE_URL = "https://crm.empresa.com.br/";
    process.env.WEB_ORIGIN = "https://a.empresa.com,https://b.empresa.com";

    expect(enderecoDeRetorno()).toBe("https://crm.empresa.com.br/api/external/presales/v1");
  });

  it("as duas ausentes: devolve vazio, e o campo não viaja no envelope (comportamento documentado, não regressão)", () => {
    delete process.env.CRM_PUBLIC_BASE_URL;
    delete process.env.WEB_ORIGIN;

    expect(enderecoDeRetorno()).toBe("");
  });

  it("CRM_PUBLIC_BASE_URL malformada (lista, por engano) falha de forma VISÍVEL em vez de gravar um endereço quebrado", () => {
    process.env.CRM_PUBLIC_BASE_URL = "https://a.empresa.com,https://b.empresa.com";
    delete process.env.WEB_ORIGIN;

    expect(() => enderecoDeRetorno()).toThrow(UnprocessableEntityException);
  });

  it("WEB_ORIGIN com valor que não é URL nenhuma também falha de forma visível", () => {
    delete process.env.CRM_PUBLIC_BASE_URL;
    process.env.WEB_ORIGIN = "nao-e-uma-url";

    expect(() => enderecoDeRetorno()).toThrow(UnprocessableEntityException);
  });
});
