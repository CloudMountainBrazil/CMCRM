import { describe, expect, it } from "vitest";
import {
  AGENTE_LABEL,
  MODO_EXECUCAO_LABEL,
  STATUS_EXECUCAO_LABEL,
  TIPO_ALVO_LABEL,
  mensagemGeracaoNaoConcluida,
  rotuloDe,
  textoLegivel,
} from "./rotulos.js";
import { findRawIdentifiers } from "./assertNoRawIdentifiers.js";

describe("rótulos compartilhados (K-CRM-D, classe b)", () => {
  it("D-1/D-10: agente por rótulo; o Gestor Comercial do agente não se confunde com o perfil", () => {
    expect(rotuloDe(AGENTE_LABEL, "qualidade-crm")).toBe("Qualidade do CRM");
    expect(rotuloDe(AGENTE_LABEL, "gestor-comercial")).toBe("Agente Gestor Comercial");
  });

  it("chave desconhecida vira texto legível, nunca o identificador", () => {
    expect(rotuloDe(AGENTE_LABEL, "agente-novo")).toBe("Agente novo");
    expect(textoLegivel("task_type_novo")).toBe("Task type novo");
    expect(rotuloDe(MODO_EXECUCAO_LABEL, "dry_run")).toBe("Simulação");
    expect(rotuloDe(TIPO_ALVO_LABEL, "opportunity")).toBe("Oportunidade");
    expect(rotuloDe(AGENTE_LABEL, null)).toBe("—");
  });

  it("D-6: a mensagem de geração não concluída traduz a situação", () => {
    const mensagem = mensagemGeracaoNaoConcluida("falha_execucao");
    expect(mensagem).toContain(STATUS_EXECUCAO_LABEL.falha_execucao);
    expect(findRawIdentifiers(mensagem)).toEqual([]);
    expect(mensagemGeracaoNaoConcluida("coisa_nova")).not.toContain("coisa_nova");
  });
});
