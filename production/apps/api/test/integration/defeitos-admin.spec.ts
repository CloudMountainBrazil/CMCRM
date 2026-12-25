import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { CmpexOutboxDrainerService } from "../../src/modules/cmpex/cmpex-outbox-drainer.service.js";
import { DedupService } from "../../src/modules/dedup/dedup.service.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { ConfirmacaoDeIdentidadeService } from "../../src/modules/privacy/confirmacao-de-identidade.service.js";
import { PreviaService } from "../../src/modules/privacy/previa.service.js";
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

const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

async function cenario(rotulo: string) {
  const org = await createSyntheticOrg(rotulo);
  orgs.push(org.id);
  const admin = await createSyntheticUser(org, `admin@${org.slug}.test`, "org_admin");
  return { org, admin, tenant: tenantOf(org, admin) };
}

async function sessao(
  orgId: string,
  userId: string,
  cmiamSid: string | null,
  criadaEm: Date,
): Promise<string> {
  const linha = await getMigratorDb()
    .insertInto("user_sessions")
    .values({
      organization_id: orgId,
      user_id: userId,
      refresh_token_hash: randomUUID(),
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      cmiam_sid: cmiamSid,
      created_at: criadaEm.toISOString(),
    } as never)
    .returning("id")
    .executeTakeFirstOrThrow();
  return linha.id;
}

describe("confirmação de identidade antes de ação sem volta", () => {
  it("conta própria: sem senha recusa, senha errada recusa, senha certa passa", async () => {
    const { org, admin, tenant } = await cenario("conf-senha");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword("Senha-Ficticia-123") })
      .where("id", "=", admin.id)
      .execute();
    const sid = await sessao(org.id, admin.id, null, new Date());
    const svc = new ConfirmacaoDeIdentidadeService(getAppDb());
    await expect(svc.exigir(tenant, sid, undefined)).rejects.toThrow("Digite a sua senha");
    await expect(svc.exigir(tenant, sid, "errada")).rejects.toThrow("não confere");
    await expect(svc.exigir(tenant, sid, "Senha-Ficticia-123")).resolves.toBeUndefined();
    await expect(svc.exigir(tenant, randomUUID(), "Senha-Ficticia-123")).rejects.toThrow(
      "entre de novo",
    );
  });

  it("conta do CMIaM: vale a PRIMEIRA entrada do sid; renovar não zera o relógio", async () => {
    const { org, admin, tenant } = await cenario("conf-cmiam");
    const svc = new ConfirmacaoDeIdentidadeService(getAppDb());
    const recente = await sessao(org.id, admin.id, "sid-novo", new Date());
    await expect(svc.exigir(tenant, recente, undefined)).resolves.toBeUndefined();
    await sessao(org.id, admin.id, "sid-velho", new Date(Date.now() - 3_600_000));
    const renovada = await sessao(org.id, admin.id, "sid-velho", new Date());
    await expect(svc.exigir(tenant, renovada, undefined)).rejects.toThrow("mais de 10 minutos");
    expect(await svc.situacao(tenant, renovada)).toEqual({ modo: "entrada", confirmada: false });
  });
});

describe("prévia e atendimento do titular", () => {
  it("expurgo: conta só o que está fora de prazo ligado, sem apagar", async () => {
    const { org, tenant } = await cenario("previa-expurgo");
    await getMigratorDb()
      .insertInto("data_retention_policies")
      .values({
        organization_id: org.id,
        data_type: "communications",
        retention_days: 30,
        enabled: true,
      })
      .execute();
    await sql`insert into communications (organization_id, channel, contact_email, created_at)
      values (${org.id}, 'email', 'a@exemplo.invalid', now() - interval '60 days'),
             (${org.id}, 'email', 'b@exemplo.invalid', now())`.execute(getMigratorDb());
    const previa = await new PreviaService(getAppDb()).expurgo(tenant);
    expect(previa.total).toBe(1);
    expect(previa.tipos.map((t) => t.tipo)).toEqual(["communications"]);
  });

  it("acesso: só entrega depois de preparar; o esquecimento tira a resposta escrita", async () => {
    const { org, tenant } = await cenario("atende-titular");
    const pessoa = await createSyntheticPerson(org, "Titular <Fictício>", ["t@exemplo.invalid"]);
    const temporal = {
      purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
      recordErasure: async () => {},
    };
    const privacidade = new PrivacyService(getAppDb(), temporal as never);
    const atendimento = new AtendimentoTitularService(getAppDb());
    const pedido = await privacidade.createDataSubjectRequest(tenant, {
      kind: "acesso",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    const entrega = { forma: "email" as const, resposta: "Enviado ao titular em anexo." };
    await expect(atendimento.entregar(tenant, pedido.id, entrega)).rejects.toThrow("prepare");
    const arquivo = await atendimento.preparar(tenant, pedido.id);
    expect(arquivo.nome).toMatch(/^acesso-.*\.html$/);
    expect(arquivo.conteudo).toContain("Titular &lt;Fictício&gt;");
    expect(arquivo.conteudo).not.toContain("<Fictício>");
    await expect(atendimento.entregar(tenant, pedido.id, entrega)).resolves.toMatchObject({
      status: "concluido",
    });

    const esquecer = await privacidade.createDataSubjectRequest(tenant, {
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    const previa = await new PreviaService(getAppDb()).esquecimento(tenant, esquecer.id);
    expect(previa.titular).toBe("Titular <Fictício>");
    expect(previa.guarda.map((g) => g.item)).toContain("Trilha de auditoria");
    await privacidade.executeForgetRequest(tenant, esquecer.id);
    const linha = (await privacidade.listDataSubjectRequests(tenant)).find(
      (p) => p.id === pedido.id,
    );
    expect(JSON.stringify(linha?.result)).not.toContain("Enviado ao titular");
    expect(JSON.stringify(linha?.result)).toContain("email");
  });
});

describe("CMPEX: desistir de envio travado", () => {
  it("sai da fila sem mudar os bytes; envio que nunca falhou não se desiste", async () => {
    const { org, admin } = await cenario("cmpex-desiste");
    const db = getMigratorDb();
    const inserir = async (estado: string, revisao: number) =>
      (
        await sql<{ id: string }>`insert into cmpex_outbox
          (organization_id, event_id, opportunity_id, revision, event_type, payload_bytes, payload_sha256, state)
          values (${org.id}, ${randomUUID()}, ${randomUUID()}, ${revisao}, 'opportunity.won',
                  convert_to('{}', 'UTF8'), ${"a".repeat(64)}, ${estado}) returning id`.execute(db)
      ).rows[0]!.id;
    const recusado = await inserir("rejected", 1);
    const novo = await inserir("pending", 1);
    const drenador = new CmpexOutboxDrainerService(getAppDb());
    expect(await drenador.desistir(org.id, novo, "motivo de teste", admin.id)).toBeNull();
    expect(await drenador.desistir(org.id, recusado, "motivo de teste", admin.id)).toEqual({
      desistido: true,
    });
    const linha = await db
      .selectFrom("cmpex_outbox")
      .select(["state", "receipt", "payload_sha256"])
      .where("id", "=", recusado)
      .executeTakeFirstOrThrow();
    expect(linha).toMatchObject({
      state: "sent",
      payload_sha256: "a".repeat(64),
      receipt: { status: "discarded", motivo: "motivo de teste", por: admin.id },
    });
  });
});

describe("duplicatas: mesclagens recentes", () => {
  it("lista o que dá para desfazer e tira da lista depois de desfeito", async () => {
    const { org, admin, tenant } = await cenario("merge-recente");
    const fica = await createSyntheticPerson(org, "Pessoa Que Fica");
    const sai = await createSyntheticPerson(org, "Pessoa Que Sai");
    const dedup = new DedupService(getAppDb());
    const { mergeId } = await dedup.merge(tenant, admin.email, "people", fica, sai);
    expect(await dedup.recentes(tenant, admin.email)).toMatchObject([
      { mergeId, vencedora: "Pessoa Que Fica", perdedora: "Pessoa Que Sai" },
    ]);
    await dedup.undo(tenant, admin.email, mergeId);
    expect(await dedup.recentes(tenant, admin.email)).toEqual([]);
  });
});
