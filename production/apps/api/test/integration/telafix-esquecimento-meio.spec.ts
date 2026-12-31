import { afterAll, describe, expect, it } from "vitest";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * Prova pela tela de 30/12, defeito 2: sem o volume do livro de eliminações, executar o
 * esquecimento dava 500, com a pessoa anonimizada e o pedido "Pendente" sem explicação.
 */
const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

async function cenario(rotulo: string) {
  const org = await createSyntheticOrg(rotulo);
  orgs.push(org.id);
  const admin = await createSyntheticUser(org, `admin@${rotulo}.test`, "org_admin");
  const personId = await createSyntheticPerson(org, "Titular do Meio", ["meio@exemplo.invalid"]);
  const chamadas = { purga: 0, livro: 0 };
  let semVolume = true;
  const svc = new PrivacyService(getAppDb(), {
    purgeSubjectAudit: async () => {
      chamadas.purga += 1;
      return { auditEntriesDeleted: 3 };
    },
    recordErasure: async () => {
      chamadas.livro += 1;
      if (semVolume) throw new Error("EACCES mkdir");
    },
  } as never);
  const ler = (id: string) =>
    getMigratorDb()
      .selectFrom("data_subject_requests")
      .select(["id", "status", "result", "executed_at"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
  return {
    org,
    personId,
    svc,
    chamadas,
    ler,
    tenant: tenantOf(org, admin),
    montarVolume: () => (semVolume = false),
  };
}

describe("esquecimento com o livro de eliminações indisponível", () => {
  it("diz que está em andamento, guarda o que falta, não se recusa e conclui ao retomar", async () => {
    const c = await cenario("telafix-meio-a");
    const pedido = await c.svc.createDataSubjectRequest(c.tenant, {
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: c.personId,
    } as never);
    const falha = {
      status: 409,
      message: expect.stringContaining("em andamento"),
    };

    await expect(c.svc.executeForgetRequest(c.tenant, pedido.id)).rejects.toMatchObject(falha);
    await expect(c.svc.executeForgetRequest(c.tenant, pedido.id)).rejects.toMatchObject(falha);
    expect(await c.ler(pedido.id)).toMatchObject({
      status: "pendente",
      result: { falta: ["livro"], auditEntriesDeleted: 3 },
    });
    await expect(c.svc.rejectDataSubjectRequest(c.tenant, pedido.id)).rejects.toMatchObject({
      status: 409,
    });

    c.montarVolume();
    await c.svc.executeForgetRequest(c.tenant, pedido.id);
    const fim = await c.ler(pedido.id);
    expect(fim.status).toBe("concluido");
    expect(fim.result).not.toHaveProperty("falta");
    expect(fim.result).toMatchObject({ auditEntriesDeleted: 3 });
    expect(c.chamadas).toEqual({ purga: 1, livro: 3 });
  });

  it("anonimização direta não nasce concluída antes do livro", async () => {
    const c = await cenario("telafix-meio-b");
    await expect(c.svc.anonymizeContact(c.tenant, "pessoa", c.personId)).rejects.toMatchObject({
      status: 409,
    });
    const [meio] = await c.svc.listDataSubjectRequests(c.tenant);
    expect(meio).toMatchObject({ status: "pendente", executedAt: null });
    c.montarVolume();
    await c.svc.executeForgetRequest(c.tenant, meio!.id);
    expect((await c.ler(meio!.id)).status).toBe("concluido");
  });
});
