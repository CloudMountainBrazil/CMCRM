import { describe, expect, it } from "vitest";
import {
  LIMITES_DA_POLITICA,
  POLITICA_PADRAO,
  mensagemDeViolacao,
  normalizarPolitica,
  requisitosDaPolitica,
  senhaCumprePolitica,
  senhaExpirada,
  violacoesDaPolitica,
  type PoliticaDeSenha,
} from "password-policy";

/**
 * Achado A01 do inventário comercial: 224 linhas de regra de senha sem um teste sequer, e é a
 * regra que muda por cliente numa instalação on-premise. Estes casos prendem a política PADRÃO
 * (12 caracteres, número e especial obrigatórios, histórico de 5, sem validade) e cada função
 * exportada do pacote, para que uma mudança de comportamento não passe em silêncio.
 */

// Política com TODAS as exigências de composição ligadas, para exercitar cada regra isolada
// sem depender do padrão de fábrica (que nasce com maiúscula/minúscula desligadas).
const POLITICA_COMPLETA: PoliticaDeSenha = {
  comprimento_minimo: 12,
  exigir_maiuscula: true,
  exigir_minuscula: true,
  exigir_numero: true,
  exigir_especial: true,
  historico_de_reuso: 5,
  validade_em_dias: 0,
};

describe("POLITICA_PADRAO", () => {
  it("é 12 caracteres, número e especial obrigatórios, sem maiúscula/minúscula, histórico 5, sem validade", () => {
    expect(POLITICA_PADRAO).toEqual({
      comprimento_minimo: 12,
      exigir_maiuscula: false,
      exigir_minuscula: false,
      exigir_numero: true,
      exigir_especial: true,
      historico_de_reuso: 5,
      validade_em_dias: 0,
    });
  });
});

describe("requisitosDaPolitica", () => {
  it("comprimento: exatamente no mínimo atende, um caractere a menos não atende", () => {
    const noMinimo = requisitosDaPolitica("123456789012", POLITICA_PADRAO);
    expect(noMinimo.find((r) => r.chave === "comprimento")?.atendido).toBe(true);
    const umAMenos = requisitosDaPolitica("12345678901", POLITICA_PADRAO);
    expect(umAMenos.find((r) => r.chave === "comprimento")?.atendido).toBe(false);
  });

  it("comprimento conta caracteres Unicode, não unidades UTF-16 (emoji não infla a contagem)", () => {
    // 6 emojis = 6 caracteres via [...senha].length, mas 12 unidades UTF-16 via .length.
    const seisEmojis = "😀😀😀😀😀😀";
    const requisitos = requisitosDaPolitica(seisEmojis, POLITICA_PADRAO);
    expect(requisitos.find((r) => r.chave === "comprimento")?.atendido).toBe(false);
  });

  it("maiúscula: só entra na lista quando exigida, e reconhece letra acentuada (\\p{Lu})", () => {
    expect(
      requisitosDaPolitica("semmaiuscula1!", POLITICA_PADRAO).some((r) => r.chave === "maiuscula"),
    ).toBe(false);
    const comMaiuscula = requisitosDaPolitica("comÁmaiuscula1!", POLITICA_COMPLETA);
    expect(comMaiuscula.find((r) => r.chave === "maiuscula")?.atendido).toBe(true);
    const semMaiuscula = requisitosDaPolitica("semmaiuscula1!", POLITICA_COMPLETA);
    expect(semMaiuscula.find((r) => r.chave === "maiuscula")?.atendido).toBe(false);
  });

  it("minúscula: só entra na lista quando exigida, e reconhece letra acentuada (\\p{Ll})", () => {
    expect(
      requisitosDaPolitica("SEMMINUSCULA1!", POLITICA_PADRAO).some((r) => r.chave === "minuscula"),
    ).toBe(false);
    const comMinuscula = requisitosDaPolitica("COMçMINUSCULA1!", POLITICA_COMPLETA);
    expect(comMinuscula.find((r) => r.chave === "minuscula")?.atendido).toBe(true);
    const semMinuscula = requisitosDaPolitica("SEMMINUSCULA1!", POLITICA_COMPLETA);
    expect(semMinuscula.find((r) => r.chave === "minuscula")?.atendido).toBe(false);
  });

  it("número: exige dígito Unicode (\\p{Nd})", () => {
    const comNumero = requisitosDaPolitica("semdigitoaqui1!", POLITICA_PADRAO);
    expect(comNumero.find((r) => r.chave === "numero")?.atendido).toBe(true);
    const semNumero = requisitosDaPolitica("semdigitoaqui!!", POLITICA_PADRAO);
    expect(semNumero.find((r) => r.chave === "numero")?.atendido).toBe(false);
  });

  it("especial: qualquer coisa fora de letra e número conta, letra acentuada não conta", () => {
    const comEspecial = requisitosDaPolitica("temespecial123!", POLITICA_PADRAO);
    expect(comEspecial.find((r) => r.chave === "especial")?.atendido).toBe(true);
    // "é" é letra (\p{L}), não caractere especial: senha só com letras acentuadas e números
    // não deve satisfazer a exigência de especial.
    const semEspecial = requisitosDaPolitica("temacentué12345", POLITICA_PADRAO);
    expect(semEspecial.find((r) => r.chave === "especial")?.atendido).toBe(false);
  });

  it("senha vazia devolve a lista inteira com atendido:false", () => {
    const requisitos = requisitosDaPolitica("", POLITICA_COMPLETA);
    expect(requisitos.every((r) => r.atendido === false)).toBe(true);
    expect(requisitos.map((r) => r.chave)).toEqual([
      "comprimento",
      "maiuscula",
      "minuscula",
      "numero",
      "especial",
    ]);
  });
});

describe("violacoesDaPolitica", () => {
  it("senha que cumpre tudo devolve lista vazia", () => {
    expect(violacoesDaPolitica("SenhaValida#123", POLITICA_COMPLETA)).toEqual([]);
  });

  it("senha que viola devolve só os textos dos requisitos não atendidos", () => {
    const violacoes = violacoesDaPolitica("semnumeronemespecial", POLITICA_PADRAO);
    expect(violacoes).toEqual(["Um número", "Um caractere especial (pontuação ou símbolo)"]);
  });
});

describe("senhaCumprePolitica", () => {
  it("true quando todos os requisitos da política padrão estão atendidos", () => {
    expect(senhaCumprePolitica("senhacomdoze1!", POLITICA_PADRAO)).toBe(true);
  });

  it("false quando falta um requisito só (número, no caso)", () => {
    expect(senhaCumprePolitica("senhacomdoze!!", POLITICA_PADRAO)).toBe(false);
  });
});

describe("mensagemDeViolacao", () => {
  it("lista vazia produz mensagem sem item nenhum antes do ponto final", () => {
    expect(mensagemDeViolacao([])).toBe("A senha não cumpre a política: .");
  });

  it("uma violação só, sem separador", () => {
    expect(mensagemDeViolacao(["Um número"])).toBe("A senha não cumpre a política: Um número.");
  });

  it("várias violações, unidas por '; '", () => {
    expect(mensagemDeViolacao(["Um número", "Um caractere especial (pontuação ou símbolo)"])).toBe(
      "A senha não cumpre a política: Um número; Um caractere especial (pontuação ou símbolo).",
    );
  });
});

describe("senhaExpirada", () => {
  const politicaComValidade: PoliticaDeSenha = { ...POLITICA_PADRAO, validade_em_dias: 30 };

  it("sem validade configurada (0), nunca expira mesmo sem trocadaEm", () => {
    expect(senhaExpirada(POLITICA_PADRAO, null)).toBe(false);
  });

  it("trocadaEm nulo com validade configurada é tratado como VENCIDA", () => {
    expect(senhaExpirada(politicaComValidade, null)).toBe(true);
    expect(senhaExpirada(politicaComValidade, undefined)).toBe(true);
  });

  it("data inválida em trocadaEm é tratada como VENCIDA", () => {
    expect(senhaExpirada(politicaComValidade, "não-é-uma-data")).toBe(true);
  });

  it("borda: exatamente no instante do vencimento já é expirada (>=)", () => {
    const trocadaEm = new Date("2026-01-01T00:00:00.000Z");
    const noVencimento = new Date("2026-01-31T00:00:00.000Z");
    expect(senhaExpirada(politicaComValidade, trocadaEm, noVencimento)).toBe(true);
  });

  it("borda: um milissegundo antes do vencimento ainda não expirou", () => {
    const trocadaEm = new Date("2026-01-01T00:00:00.000Z");
    const antesDoVencimento = new Date("2026-01-30T23:59:59.999Z");
    expect(senhaExpirada(politicaComValidade, trocadaEm, antesDoVencimento)).toBe(false);
  });

  it("aceita trocadaEm como string", () => {
    expect(
      senhaExpirada(
        politicaComValidade,
        "2026-01-01T00:00:00.000Z",
        new Date("2026-01-31T00:00:00.000Z"),
      ),
    ).toBe(true);
  });
});

describe("normalizarPolitica", () => {
  it("entrada ausente ou nula devolve o valor atual (ou o padrão, se não houver atual)", () => {
    expect(normalizarPolitica(null)).toEqual(POLITICA_PADRAO);
    expect(normalizarPolitica(undefined)).toEqual(POLITICA_PADRAO);
  });

  it("campo ausente na entrada mantém o valor atual, não o de fábrica", () => {
    const atual: PoliticaDeSenha = { ...POLITICA_PADRAO, comprimento_minimo: 16 };
    const normalizada = normalizarPolitica({}, atual);
    expect(normalizada.comprimento_minimo).toBe(16);
  });

  it("comprimento_minimo abaixo do piso (8) é grampeado no piso, não recusado", () => {
    const normalizada = normalizarPolitica({ comprimento_minimo: 4 }, POLITICA_PADRAO);
    expect(normalizada.comprimento_minimo).toBe(LIMITES_DA_POLITICA.comprimento_minimo.minimo);
  });

  it("comprimento_minimo acima do teto (128) é grampeado no teto", () => {
    const normalizada = normalizarPolitica({ comprimento_minimo: 9999 }, POLITICA_PADRAO);
    expect(normalizada.comprimento_minimo).toBe(LIMITES_DA_POLITICA.comprimento_minimo.maximo);
  });

  it("borda: exatamente no piso e no teto passa sem alteração", () => {
    const noPiso = normalizarPolitica({ comprimento_minimo: 8 }, POLITICA_PADRAO);
    expect(noPiso.comprimento_minimo).toBe(8);
    const noTeto = normalizarPolitica({ comprimento_minimo: 128 }, POLITICA_PADRAO);
    expect(noTeto.comprimento_minimo).toBe(128);
  });

  it("historico_de_reuso: abaixo de 0 grampeia em 0, acima de 24 grampeia em 24", () => {
    expect(normalizarPolitica({ historico_de_reuso: -3 }, POLITICA_PADRAO).historico_de_reuso).toBe(
      0,
    );
    expect(
      normalizarPolitica({ historico_de_reuso: 999 }, POLITICA_PADRAO).historico_de_reuso,
    ).toBe(24);
  });

  it("validade_em_dias: abaixo de 0 grampeia em 0, acima de 3650 grampeia em 3650", () => {
    expect(normalizarPolitica({ validade_em_dias: -1 }, POLITICA_PADRAO).validade_em_dias).toBe(0);
    expect(normalizarPolitica({ validade_em_dias: 999999 }, POLITICA_PADRAO).validade_em_dias).toBe(
      3650,
    );
  });

  it("valor não numérico (config de cliente malformada) mantém o valor atual, não zera", () => {
    const atual: PoliticaDeSenha = { ...POLITICA_PADRAO, comprimento_minimo: 20 };
    // @ts-expect-error — exercitando entrada inválida vinda de configuração externa
    const normalizada = normalizarPolitica({ comprimento_minimo: "vinte" }, atual);
    expect(normalizada.comprimento_minimo).toBe(20);
  });

  it("comprimento_minimo fracionário é truncado antes de comparar aos limites", () => {
    const normalizada = normalizarPolitica({ comprimento_minimo: 12.9 }, POLITICA_PADRAO);
    expect(normalizada.comprimento_minimo).toBe(12);
  });

  it("booleans só substituem o atual quando vêm como boolean de fato", () => {
    const atual: PoliticaDeSenha = { ...POLITICA_PADRAO, exigir_maiuscula: true };
    const normalizada = normalizarPolitica({ exigir_maiuscula: false }, atual);
    expect(normalizada.exigir_maiuscula).toBe(false);
    // @ts-expect-error — valor não-boolean vindo de config malformada não deve substituir
    const mantida = normalizarPolitica({ exigir_maiuscula: "sim" }, atual);
    expect(mantida.exigir_maiuscula).toBe(true);
  });
});
