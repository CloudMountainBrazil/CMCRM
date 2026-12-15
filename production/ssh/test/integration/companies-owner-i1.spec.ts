import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { USER_AUDIT_PURGER } from "../../src/modules/users-teams/user-audit-purger.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Obra 1, I1 (17/11/2026) — pendência (a): os três caminhos que mexem em dono de conta fora de
 * `assertOwnerAssignable`, achado da B2.
 *
 *  - `UsersTeamsService.reassignPortfolio` (via `deactivateUser`/`removeUser`) GRAVA
 *    `companies.owner_user_id` em massa: destino só ATIVO da mesma organização e permissão
 *    `companies.owner.reassign` checada antes da transação.
 *  - `CompaniesService.importCsv` NÃO grava `owner_user_id` (o CSV não tem coluna de dono): a
 *    linha importada nasce sem dono. O teste trava isso — se alguém um dia acrescentar a coluna,
 *    precisa passar pela validação e este teste vai pedir a nova regra.
 *  - O enriquecimento por CNPJ NÃO grava `owner_user_id`: `create` sem `ownerUserId` nasce sem
 *    dono mesmo com a fonte externa devolvendo dados.
 */
describe("Dono da conta — caminhos fora de assertOwnerAssignable (I1)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let admin: SyntheticUser;
  let semReassign: SyntheticUser;
  let destinoAtivo: SyntheticUser;
  let destinoPendente: SyntheticUser;
  let destinoOutroTenant: SyntheticUser;
  let users: UsersTeamsService;
  let companies: CompaniesService;

  async function usuario(org: SyntheticOrg, email: string, status: string) {
    const user = await createSyntheticUser(org, email, "member");
    await getMigratorDb().updateTable("users").set({ status }).where("id", "=", user.id).execute();
    return user;
  }

  /** Cria um usuário de origem com uma conta sob sua responsabilidade. */
  async function origemComConta(email: string) {
    const origem = await createSyntheticUser(orgA, email, "member");
    const contaId = await createSyntheticCompany(orgA, `Conta de ${email}`, {});
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: origem.id })
      .where("id", "=", contaId)
      .execute();
    return { origem, contaId };
  }

  async function donoDe(id: string): Promise<string | null> {
    const row = await getMigratorDb()
      .selectFrom("companies")
      .select(["owner_user_id as ownerUserId"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return row.ownerUserId;
  }

  async function statusDe(id: string): Promise<string> {
    const row = await getMigratorDb()
      .selectFrom("users")
      .select("status")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return row.status;
  }

  /** Sessão aberta (sem `revoked_at`) do usuário, direto no banco. */
  async function criarSessao(userId: string): Promise<string> {
    const row = await getMigratorDb()
      .insertInto("user_sessions")
      .values({
        organization_id: orgA.id,
        user_id: userId,
        refresh_token_hash: randomUUID(),
        expires_at: new Date(Date.now() + 864e5).toISOString(),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function sessaoDe(id: string) {
    return getMigratorDb()
      .selectFrom("user_sessions")
      .select(["revoked_at as revokedAt", "revoked_reason as revokedReason"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
  }

  beforeAll(async () => {
    orgA = await createSyntheticOrg("i1-dono-a");
    orgB = await createSyntheticOrg("i1-dono-b");
    admin = await createSyntheticUser(orgA, "admin@i1.cmcrm", "org_admin");
    destinoAtivo = await usuario(orgA, "ativo@i1.cmcrm", "ativo");
    destinoPendente = await usuario(orgA, "pendente@i1.cmcrm", "convite-pendente");
    destinoOutroTenant = await usuario(orgB, "foreign@i1.cmcrm", "ativo");
    // Membro com perfil PERSONALIZADO só com `business.write` (sem `companies.owner.reassign`).
    semReassign = await createSyntheticUser(orgA, "semreassign@i1.cmcrm", "member");
    const perfil = await getMigratorDb()
      .insertInto("permission_profiles")
      .values({
        organization_id: orgA.id,
        slug: "so-escrita-i1",
        name: "Só escrita (I1)",
        job_role: "Teste",
        capabilities: JSON.stringify(["business.write"]),
        is_system: false,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: perfil.id })
      .where("id", "=", semReassign.id)
      .execute();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
        UsersTeamsModule,
      ],
    })
      // A trilha do titular eliminado sai pelo worker (Temporal): aqui o ponto é a sessão e o repasse.
      .overrideProvider(USER_AUDIT_PURGER)
      .useValue({ purge: async () => ({ auditEntriesDeleted: 0 }) })
      .overrideProvider(CnpjEnrichmentService)
      .useValue({
        // A fonte externa responde COM dados — o ponto é que nem assim o enriquecimento toca o dono.
        tryEnrich: async () =>
          ({
            legalName: "Enriquecida I1 LTDA",
            partners: [],
            cnaeCode: "6201501",
            cnaeDescription: "Desenvolvimento de programas",
            cnaeSecondary: [],
          }) as never,
      })
      .compile();
    users = moduleRef.get(UsersTeamsService);
    companies = moduleRef.get(CompaniesService);
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  describe("reassignPortfolio (desativar/remover usuário com reatribuição)", () => {
    it("destino ATIVO da mesma organização + org_admin: a carteira muda de dono", async () => {
      const { origem, contaId } = await origemComConta("o1@i1.cmcrm");
      await users.deactivateUser(
        tenantOf(orgA, admin),
        origem.id,
        { reassignToUserId: destinoAtivo.id },
        admin.email,
      );
      expect(await donoDe(contaId)).toBe(destinoAtivo.id);
      expect(await statusDe(origem.id)).toBe("inativo");
    });

    it("destino com convite pendente é recusado (400) e a carteira fica com a origem", async () => {
      const { origem, contaId } = await origemComConta("o2@i1.cmcrm");
      await expect(
        users.deactivateUser(
          tenantOf(orgA, admin),
          origem.id,
          { reassignToUserId: destinoPendente.id },
          admin.email,
        ),
      ).rejects.toThrow(/precisa estar ativo/);
      expect(await donoDe(contaId)).toBe(origem.id);
      // a transação inteira reverteu: o usuário não ficou inativo pela metade
      expect(await statusDe(origem.id)).toBe("ativo");
    });

    it("destino de OUTRA organização é recusado (RLS esconde o usuário) e nada muda", async () => {
      const { origem, contaId } = await origemComConta("o3@i1.cmcrm");
      await expect(
        users.removeUser(
          tenantOf(orgA, admin),
          origem.id,
          { reassignToUserId: destinoOutroTenant.id },
          admin.email,
        ),
      ).rejects.toThrow(/destino não encontrado/);
      expect(await donoDe(contaId)).toBe(origem.id);
      expect(await statusDe(origem.id)).toBe("ativo");
    });

    it("quem não tem companies.owner.reassign recebe 403 e nada muda (nem a sessão é revogada)", async () => {
      const { origem, contaId } = await origemComConta("o4@i1.cmcrm");
      await expect(
        users.deactivateUser(
          tenantOf(orgA, semReassign),
          origem.id,
          { reassignToUserId: destinoAtivo.id },
          semReassign.email,
        ),
      ).rejects.toThrow(/permissão de trocar o responsável/);
      expect(await donoDe(contaId)).toBe(origem.id);
      expect(await statusDe(origem.id)).toBe("ativo");
    });

    it("sem viewerEmail (chamador interno) a resposta é 'não pode' — fail-closed", async () => {
      const { origem, contaId } = await origemComConta("o5@i1.cmcrm");
      await expect(
        users.removeUser(tenantContextDe(origem), origem.id, {
          reassignToUserId: destinoAtivo.id,
        }),
      ).rejects.toThrow();
      expect(await donoDe(contaId)).toBe(origem.id);
    });

    it("desativar SEM reatribuir não exige a permissão (nenhum dono é trocado)", async () => {
      const { origem, contaId } = await origemComConta("o6@i1.cmcrm");
      await users.deactivateUser(tenantOf(orgA, admin), origem.id, {}, semReassign.email);
      expect(await donoDe(contaId)).toBe(origem.id);
      expect(await statusDe(origem.id)).toBe("inativo");
    });

    it("destino pendente recusado em deactivateUser NÃO revoga a sessão da origem", async () => {
      const { origem } = await origemComConta("o7@i1.cmcrm");
      const sessaoId = await criarSessao(origem.id);
      await expect(
        users.deactivateUser(
          tenantOf(orgA, admin),
          origem.id,
          { reassignToUserId: destinoPendente.id },
          admin.email,
        ),
      ).rejects.toThrow(/precisa estar ativo/);
      expect((await sessaoDe(sessaoId)).revokedAt).toBeNull();
      expect(await statusDe(origem.id)).toBe("ativo");
    });

    it("destino de outra organização recusado em removeUser NÃO revoga a sessão da origem", async () => {
      const { origem } = await origemComConta("o8@i1.cmcrm");
      const sessaoId = await criarSessao(origem.id);
      await expect(
        users.removeUser(
          tenantOf(orgA, admin),
          origem.id,
          { reassignToUserId: destinoOutroTenant.id },
          admin.email,
        ),
      ).rejects.toThrow(/destino não encontrado/);
      expect((await sessaoDe(sessaoId)).revokedAt).toBeNull();
      expect(await statusDe(origem.id)).toBe("ativo");
    });

    it("destino igual à origem recusado em deactivateUser NÃO revoga a sessão da origem", async () => {
      const { origem } = await origemComConta("o9@i1.cmcrm");
      const sessaoId = await criarSessao(origem.id);
      await expect(
        users.deactivateUser(
          tenantOf(orgA, admin),
          origem.id,
          { reassignToUserId: origem.id },
          admin.email,
        ),
      ).rejects.toThrow(/mesmo usuário/);
      expect((await sessaoDe(sessaoId)).revokedAt).toBeNull();
      expect(await statusDe(origem.id)).toBe("ativo");
    });

    it("controle: destino ativo em deactivateUser revoga a sessão ('desativacao') e move a conta", async () => {
      const { origem, contaId } = await origemComConta("o10@i1.cmcrm");
      const sessaoId = await criarSessao(origem.id);
      await users.deactivateUser(
        tenantOf(orgA, admin),
        origem.id,
        { reassignToUserId: destinoAtivo.id },
        admin.email,
      );
      const sessao = await sessaoDe(sessaoId);
      expect(sessao.revokedAt).not.toBeNull();
      expect(sessao.revokedReason).toBe("desativacao");
      expect(await donoDe(contaId)).toBe(destinoAtivo.id);
    });

    it("controle: removeUser sem reassignToUserId revoga a sessão", async () => {
      const { origem } = await origemComConta("o11@i1.cmcrm");
      const sessaoId = await criarSessao(origem.id);
      await users.removeUser(tenantOf(orgA, admin), origem.id, {}, admin.email);
      expect((await sessaoDe(sessaoId)).revokedAt).not.toBeNull();
    });
  });

  function tenantContextDe(user: SyntheticUser) {
    // ator diferente do alvo: `assertNotSelf` roda antes da checagem que este teste exercita
    return { ...tenantOf(orgA, admin), userId: user.id === admin.id ? "x" : admin.id };
  }

  describe("importCsv e enriquecimento NÃO gravam owner_user_id", () => {
    it("importCsv: as contas importadas nascem sem dono (o CSV não tem coluna de dono)", async () => {
      const csv = ["nome,segmento", "Importada I1 A,Varejo", "Importada I1 B,Indústria"].join("\n");
      const result = await companies.importCsv(tenantOf(orgA, admin), csv);
      expect(result.imported).toBe(2);
      const rows = await getMigratorDb()
        .selectFrom("companies")
        .select(["name", "owner_user_id as ownerUserId"])
        .where("organization_id", "=", orgA.id)
        .where("origin", "=", "import-csv")
        .execute();
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row.ownerUserId).toBeNull();
    });

    it("importCsv: uma coluna 'dono' no cabeçalho é ignorada — não vira responsável por fora da validação", async () => {
      const csv = ["nome,dono", `Importada I1 C,${destinoPendente.id}`].join("\n");
      await companies.importCsv(tenantOf(orgA, admin), csv);
      const row = await getMigratorDb()
        .selectFrom("companies")
        .select(["owner_user_id as ownerUserId"])
        .where("organization_id", "=", orgA.id)
        .where("name", "=", "Importada I1 C")
        .executeTakeFirstOrThrow();
      expect(row.ownerUserId).toBeNull();
    });

    it("enriquecimento por CNPJ: criar conta sem ownerUserId continua sem dono, mesmo com a fonte respondendo", async () => {
      const created = (await companies.create(tenantOf(orgA, admin), admin.email, {
        name: "Enriquecida I1",
        taxId: "11222333000181",
      } as never)) as { id: string };
      expect(await donoDe(created.id)).toBeNull();
    });
  });
});
