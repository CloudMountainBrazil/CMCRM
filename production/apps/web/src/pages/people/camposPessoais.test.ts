import { describe, expect, it } from "vitest";
import { CAMPOS_PESSOAIS_VAZIOS, lerCamposPessoais } from "./camposPessoais.js";

describe("campos pessoais (R4-3-007)", () => {
  it("tudo vazio é válido e não inventa data", () => {
    expect(lerCamposPessoais(CAMPOS_PESSOAIS_VAZIOS)).toMatchObject({
      erro: null,
      birth: null,
      birthdayReminder: false,
    });
  });

  it("dia e mês vão sem ano; só dia é recusado", () => {
    const lido = lerCamposPessoais({ ...CAMPOS_PESSOAIS_VAZIOS, dia: "12", mes: "3" });
    expect(lido.erro === null && lido.birth).toEqual({ day: 12, month: 3 });
    expect(lerCamposPessoais({ ...CAMPOS_PESSOAIS_VAZIOS, dia: "12" }).erro).toContain("dia e mês");
  });

  it("link sem http é recusado", () => {
    expect(
      lerCamposPessoais({ ...CAMPOS_PESSOAIS_VAZIOS, redes: "javascript:alert(1)" }).erro,
    ).toContain("http");
  });
});
