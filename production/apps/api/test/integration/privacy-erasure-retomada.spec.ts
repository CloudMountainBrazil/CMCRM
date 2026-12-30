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
 * Piloto cloudflare (15/12/2026): se a purga da trilha ou o livro falha DEPOIS do commit da
 * anonimização, a retentativa tem de retomar a purga (antes: "já foi anonimizada" e o dado
 * pessoal ficava na trilha). A trilha não é apagada por este teste: ele conta chamadas à purga.
 */
const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

function temporalQueFalhaUmaVez() {
  const chamadas = { purga: [] as string[][], livro: 0 };
  let falhar = true;
  return {
    chamadas,
    temporal: {
      purgeSubjectAudit: async (_org: string, ids: string[]) => {
        chamadas.purga.push(ids);
        if (falhar) {
          falhar = false;
          throw new Error("worker fora do ar");
        }
        return { auditEntriesDeleted: 0 };
      },
      recordErasure: async () => {
        chamadas.livro += 1;
      },
    },
  };
}

async function cenario(rotulo: string) {
  const org = await createSyntheticOrg(rotulo);
  orgs.push(org.id);
  const admin = await createSyntheticUser(org, `admin@${rotulo}.test`, "org_admin");
  const personId = await createSyntheticPerson(org, "Titular Retomada", ["ret@exemplo.invalid"]);
  return { org, admin, personId };
}

describe("eliminação: retomada da purga depois de falha pós-commit", () => {
  it("pedido formal: 1ª execução falha na purga, a 2ª retoma e conclui com os mesmos ids", async () => {
    const { org, admin, personId } = await cenario("erase-retoma-a");
    const { temporal, chamadas } = temporalQueFalhaUmaVez();
    const svc = new PrivacyService(getAppDb(), temporal as never);
    const tenant = tenantOf(org, admin);
    const pedido = await svc.createDataSubjectRequest(tenant, {
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: personId,
    } as never);

    await expect(svc.executeForgetRequest(tenant, pedido.id)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("Repita a execução para concluir"),
    });
    const meio = await getMigratorDb()
      .selectFrom("data_subject_requests")
      .select(["status"])
      .where("id", "=", pedido.id)
      .executeTakeFirstOrThrow();
    expect(meio.status).toBe("pendente");

    const fim = await svc.executeForgetRequest(tenant, pedido.id);
    expect(fim.status).toBe("concluido");
    expect(chamadas.purga).toHaveLength(2);
    expect(chamadas.purga[1]).toEqual(chamadas.purga[0]);
    expect(chamadas.purga[0]).toContain(personId);
    expect(chamadas.livro).toBe(1);
    expect(JSON.stringify(fim.result)).not.toContain("purga-pendente");
  });

  it("anonimização direta: a mesma retentativa retoma e não cria segundo pedido", async () => {
    const { org, admin, personId } = await cenario("erase-retoma-b");
    const { temporal, chamadas } = temporalQueFalhaUmaVez();
    const svc = new PrivacyService(getAppDb(), temporal as never);
    const tenant = tenantOf(org, admin);

    await expect(svc.anonymizeContact(tenant, "pessoa", personId)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("Repita a execução para concluir"),
    });
    const ok = await svc.anonymizeContact(tenant, "pessoa", personId);
    expect(ok.subjectId).toBe(personId);
    expect(chamadas.purga).toHaveLength(2);
    expect(chamadas.purga[1]).toEqual(chamadas.purga[0]);
    expect(chamadas.livro).toBe(1);
    const pedidos = await getMigratorDb()
      .selectFrom("data_subject_requests")
      .select(["id", "result"])
      .where("subject_id", "=", personId)
      .execute();
    expect(pedidos).toHaveLength(1);
    expect(JSON.stringify(pedidos[0]!.result)).not.toContain("purga-pendente");
  });
});
