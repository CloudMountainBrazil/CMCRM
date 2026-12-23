import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  relatorioDaVirada,
  setMode,
} from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import {
  ambienteDeContingencia,
  marcarFeedLido,
  materialDosAdministradores,
  prepararVirada,
} from "../helpers/virada.js";

/** A virada: lista de quem perde o acesso, confirmação escrita e recusa sem contingência. */
const OPERADOR = "teste-virada";

describe("virada para managed", () => {
  let iamAdmin: Kysely<Database>;
  let org: SyntheticOrg;
  let solta: SyntheticUser;
  const env = ambienteDeContingencia();

  const modo = async () =>
    (
      await getMigratorDb()
        .selectFrom("iam_integration")
        .select("integration_mode")
        .where("organization_id", "=", org.id)
        .executeTakeFirstOrThrow()
    ).integration_mode;
  const virar = (confirmacao?: string, ambiente = env) =>
    setMode(iamAdmin, org.id, "managed", OPERADOR, { confirmacao, env: ambiente });
  const relatorio = () => relatorioDaVirada(iamAdmin, org.id, OPERADOR, env);

  beforeAll(async () => {
    const url = process.env.IAM_ADMIN_DATABASE_URL;
    if (!url) throw new Error("IAM_ADMIN_DATABASE_URL ausente");
    iamAdmin = createDb(createPool(url, 3));
    org = await createSyntheticOrg("virada");
    solta = await createSyntheticUser(org, `solta-${org.id}@virada.test`);
    await setMode(iamAdmin, org.id, "preparing", OPERADOR);
  });
  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await iamAdmin.destroy();
    await closeTestDbConnections();
  });

  it("sem administrador vinculado nem material de contingência, recusa e não muda nada", async () => {
    const r = await relatorio();
    expect(r.pendencias.join(" ")).toMatch(/administrador/);
    expect(r.pendencias.join(" ")).toMatch(/contingency/);
    await expect(virar(r.confirmacao)).rejects.toThrow(/a virada não liga/);
    expect(await modo()).toBe("preparing");
  });

  it("sem pepper ou sem endereço da sonda, recusa mesmo com o resto pronto", async () => {
    await prepararVirada(iamAdmin, org, OPERADOR);
    await materialDosAdministradores(org);
    await marcarFeedLido(org);
    const { confirmacao } = await relatorio();
    await expect(virar(confirmacao, {})).rejects.toThrow(/pepper.*CMIAM_PROBE_BASE_URL/);
    expect(await modo()).toBe("preparing");
  });

  it("lista quem perde o acesso e exige a confirmação da lista de agora", async () => {
    const antes = await relatorio();
    expect(antes.pendencias).toEqual([]);
    expect(antes.semAcesso.map((c) => c.id)).toContain(solta.id);
    await expect(virar()).rejects.toThrow(/falta confirmar/);

    // A lista mudou depois de conferida: a confirmação anterior não vale.
    const outra = await createSyntheticUser(org, `outra-${org.id}@virada.test`);
    await expect(virar(antes.confirmacao)).rejects.toThrow(/falta confirmar/);
    expect(await modo()).toBe("preparing");

    const agora = await relatorio();
    await virar(agora.confirmacao);
    expect(await modo()).toBe("managed");
    const trilha = await getMigratorDb()
      .selectFrom("audit_log")
      .select("changes")
      .where("organization_id", "=", org.id)
      .where("action", "=", "iam.mode_changed")
      .orderBy("created_at", "desc")
      .executeTakeFirstOrThrow();
    const gravado = JSON.stringify(trilha.changes);
    expect(gravado).toContain(solta.id);
    expect(gravado).toContain(outra.id);
    expect(gravado).not.toContain("@virada.test");
  });
});
