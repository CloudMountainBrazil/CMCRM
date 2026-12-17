import { randomBytes, randomUUID } from "node:crypto";
import { aplicarChaveCmpexDaLicenca, resolveCmpexPairKey } from "db";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getMigratorDb,
} from "../helpers/test-db.js";

/**
 * CMPEX F7, K1-CRM-C — A2 (país: nome -> ISO-2 só na emissão) e A4 (chave do par vinda da licença).
 */
describe("A2 — cmpex_pais_iso2: tabela ISO 3166 completa, só na emissão", () => {
  const db = () => getMigratorDb();
  const iso = async (v: string | null) =>
    (await sql<{ r: string | null }>`select cmpex_pais_iso2(${v}) as r`.execute(db())).rows[0]?.r;

  beforeAll(() => {
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  });
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("traduz o nome (pt, en, es, apelidos), sem acento e sem diferença de caixa", async () => {
    expect(await iso("Brasil")).toBe("BR");
    expect(await iso("  brazil ")).toBe("BR");
    expect(await iso("Alemanha")).toBe("DE");
    expect(await iso("GERMANY")).toBe("DE");
    expect(await iso("Estados Unidos")).toBe("US");
    expect(await iso("EUA")).toBe("US");
    expect(await iso("Côte d’Ivoire")).toBe("CI");
    expect(await iso("São Tomé e Príncipe")).toBe("ST");
    expect(await iso("Bósnia e Herzegovina")).toBe("BA");
    expect(await iso("Reino Unido")).toBe("GB");
  });

  it("cobre os 249 códigos ISO 3166-1 alfa-2: o nome pt e o nome en de cada um voltam ao próprio código", async () => {
    const en = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const pt = new Intl.DisplayNames(["pt-BR"], { type: "region", fallback: "none" });
    const distintos = (
      await sql<{ n: string }>`select count(distinct iso2)::text as n from (
        select cmpex_pais_iso2(c) as iso2 from unnest(string_to_array(${"AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"}, ' ')) as c) t where iso2 is not null`.execute(
        db(),
      )
    ).rows[0]?.n;
    expect(distintos).toBe("249");
    const falhas: string[] = [];
    for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ")
      for (const b of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
        const code = a + b;
        const known = (await iso(code)) === code;
        if (!known) continue;
        for (const nome of [en.of(code), pt.of(code)]) {
          if (nome && (await iso(nome)) !== code) falhas.push(`${code}:${nome}`);
        }
      }
    expect(falhas).toEqual([]);
  });

  it("sem correspondência devolve NULL: nunca inventa; código ISO-2 inexistente também", async () => {
    expect(await iso("Atlântida")).toBeNull();
    expect(await iso("")).toBeNull();
    expect(await iso(null)).toBeNull();
    expect(await iso("XX")).toBeNull();
    expect(await iso("Brasil Imperial")).toBeNull();
  });

  it("a emissão: nome casado vira `pais`; sem correspondência o campo SAI AUSENTE; o gravado não é reescrito", async () => {
    const org = await createSyntheticOrg("cmpex-iso");
    try {
      const dados = async (country: string) => {
        await db().updateTable("organizations").set({ country }).where("id", "=", org.id).execute();
        const r = await sql<{ d: Record<string, string> }>`
          select cmpex_dados_base(${org.id}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid, 'BRL', 1) as d`.execute(
          db(),
        );
        return r.rows[0]?.d ?? {};
      };
      expect(await dados("Alemanha")).toMatchObject({ pais: "DE" });
      expect(await dados("Brasil")).toMatchObject({ pais: "BR" });
      expect(await dados("Atlântida")).not.toHaveProperty("pais");
      const gravado = await db()
        .selectFrom("organizations")
        .select("country")
        .where("id", "=", org.id)
        .executeTakeFirstOrThrow();
      expect(gravado.country).toBe("Atlântida");
    } finally {
      await deleteSyntheticOrg(org.id);
    }
  });
});

describe("A4 — chave do par CMPEX pela licença assinada (pair_key_cmpex)", () => {
  const db = () => getMigratorDb();
  const CHAVE = "cmpex_pair_TESTE_aaaaaaaaaaaaaaaaaaaaaaaa";

  it("recebida, mantida, trocada, removida (revogação) e ausente; fica cifrada", async () => {
    await db().deleteFrom("platform_cmpex_pair").where("id", "=", "singleton").execute();
    expect(await aplicarChaveCmpexDaLicenca(db(), {})).toMatchObject({ estado: "ausente" });
    expect(await resolveCmpexPairKey(db())).toBeNull();

    expect(await aplicarChaveCmpexDaLicenca(db(), { pair_key_cmpex: CHAVE })).toMatchObject({
      estado: "recebida",
      mudou: true,
    });
    expect(await resolveCmpexPairKey(db())).toBe(CHAVE);
    const linha = await db()
      .selectFrom("platform_cmpex_pair")
      .selectAll()
      .where("id", "=", "singleton")
      .executeTakeFirstOrThrow();
    expect(linha.pair_key_encrypted).not.toContain(CHAVE);
    expect(linha.pair_key_hint).toBe(CHAVE.slice(-4));

    expect(await aplicarChaveCmpexDaLicenca(db(), { pair_key_cmpex: CHAVE })).toMatchObject({
      estado: "mantida",
      mudou: false,
    });
    expect(await aplicarChaveCmpexDaLicenca(db(), { pair_key_cmpex: `${CHAVE}2` })).toMatchObject({
      estado: "recebida",
    });
    // O campo `pair_key` do PreSales não é a chave do CMPEX.
    expect(await aplicarChaveCmpexDaLicenca(db(), { pair_key: "outra" } as never)).toMatchObject({
      estado: "removida",
    });
    expect(await resolveCmpexPairKey(db())).toBeNull();
    await db().deleteFrom("platform_cmpex_pair").where("id", "=", "singleton").execute();
  });
});
