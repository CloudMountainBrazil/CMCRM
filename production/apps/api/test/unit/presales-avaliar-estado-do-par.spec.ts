import { describe, expect, it } from "vitest";
import { avaliarEstadoDoPar, type PresalesPairState } from "db";

function estado(overrides: Partial<PresalesPairState> = {}): PresalesPairState {
  return {
    hasKey: true,
    keyHint: "ab12",
    keyReceivedAt: "2026-11-01T00:00:00.000Z",
    keyRemovedAt: null,
    environment: "producao",
    presalesInstallationId: "inst-1",
    presalesCustomerId: "cust-1",
    presalesEnvironment: "producao",
    queueEnabled: true,
    verifiedAt: "2026-11-08T00:00:00.000Z",
    verifyError: null,
    crossEnvironment: false,
    baseUrlConfigured: true,
    ...overrides,
  };
}

/**
 * CMCRM-035 (QA F2, 08/11/2026, unidade U-CRMB-25): `avaliarEstadoDoPar` é a conta que
 * `PresalesService.status()` já fazia inline e que `IntegrationCatalogService.getCatalog()`
 * (aba "Outras integrações") agora reusa para o campo `technicalPair`, em vez de ter a sua
 * própria noção de "integrado" — o bug era exatamente duas contas divergentes do MESMO par.
 * Este teste fixa o contrato da função isolada (sem banco, sem rede), e é a prova de que as
 * duas telas não podem mais divergir: qualquer mudança aqui vale para as duas ao mesmo tempo.
 */
describe("avaliarEstadoDoPar", () => {
  it("integrado quando há chave, endereço configurado e a fila respondeu habilitada", () => {
    expect(avaliarEstadoDoPar(estado())).toEqual({ integrado: true, motivo: null });
  });

  it("não integrado sem chave nenhuma", () => {
    const resultado = avaliarEstadoDoPar(estado({ hasKey: false, keyRemovedAt: null }));
    expect(resultado.integrado).toBe(false);
    expect(resultado.motivo).toContain("Nenhuma ligação com o CMPCP foi criada");
  });

  it("não integrado quando a chave foi revogada (par desfeito no CMSaaS)", () => {
    const resultado = avaliarEstadoDoPar(
      estado({ hasKey: false, keyRemovedAt: "2026-11-05T00:00:00.000Z" }),
    );
    expect(resultado.integrado).toBe(false);
    expect(resultado.motivo).toContain("foi desfeita no CMSaaS");
  });

  it("não integrado quando a chave chegou mas PRESALES_BASE_URL não está configurado", () => {
    const resultado = avaliarEstadoDoPar(estado({ baseUrlConfigured: false }));
    expect(resultado.integrado).toBe(false);
    expect(resultado.motivo).toContain("endereço do CMPCP não está configurado");
  });

  it("não integrado quando o PreSales respondeu que a fila não está habilitada do lado dele", () => {
    const resultado = avaliarEstadoDoPar(estado({ queueEnabled: false }));
    expect(resultado.integrado).toBe(false);
    expect(resultado.motivo).toContain("ainda não está pronto");
  });

  it("não integrado, o erro técnico não vai para a tela quando a última verificação falhou", () => {
    const resultado = avaliarEstadoDoPar(
      estado({ queueEnabled: null, verifyError: "timeout ao chamar /pair/verify" }),
    );
    expect(resultado.integrado).toBe(false);
    expect(resultado.motivo).toBe(
      "A última verificação da ligação falhou. Tente verificar de novo; se continuar, avise o suporte.",
    );
  });

  it("não integrado, motivo honesto quando o par nunca foi verificado", () => {
    const resultado = avaliarEstadoDoPar(estado({ queueEnabled: null, verifyError: null }));
    expect(resultado.integrado).toBe(false);
    expect(resultado.motivo).toBe("A ligação com o CMPCP ainda não foi verificada.");
  });
});
