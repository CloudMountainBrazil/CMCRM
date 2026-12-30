import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import { tituloDoMarco } from "../../src/modules/presales-inbound/inbound-contract.js";
import { SYSTEM_PROFILE_SEEDS } from "../../src/modules/permissions/permission-profiles.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-VIDEO5. D9: o seletor de dono de oportunidade lista só ATIVOS com perfil comercial (a regra
 * da fila "Sem dono"). D10: marcar aviso(s) como lido(s), inclusive como Administrador, e o aviso
 * de oportunidade renomeada mostra o nome ATUAL (a linha gravada no banco não é reescrita).
 */
describe("CRM-VIDEO5: D9 seletor de dono e D10 sino", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let vendedor: SyntheticUser;
  let gestor: SyntheticUser;
  let desativado: SyntheticUser;
  let preVendas: SyntheticUser;
  let semPerfil: SyntheticUser;
  let adminDiretor: SyntheticUser;
  let diretorSemAdmin: SyntheticUser;
  let usersTeams: UsersTeamsService;
  let sino: NotificationsService;

  async function comPerfil(user: SyntheticUser, slug: string) {
    const seed = SYSTEM_PROFILE_SEEDS.find((s) => s.slug === slug);
    if (!seed) throw new Error(`seed ${slug} ausente`);
    const existente = await getMigratorDb()
      .selectFrom("permission_profiles")
      .select("id")
      .where("organization_id", "=", org.id)
      .where("slug", "=", slug)
      .executeTakeFirst();
    const id =
      existente?.id ??
      (
        await getMigratorDb()
          .insertInto("permission_profiles")
          .values({
            organization_id: org.id,
            slug: seed.slug,
            name: seed.name,
            job_role: seed.job_role,
            capabilities: JSON.stringify(seed.capabilities),
            is_system: true,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: id })
      .where("id", "=", user.id)
      .execute();
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("video5");
    // org_admin sem perfil comercial = a conta técnica "ZAP Admin Esteira" da gravação.
    admin = await createSyntheticUser(org, "admin@v5.test", "org_admin");
    vendedor = await createSyntheticUser(org, "vendedor@v5.test", "member"); // executivo-comercial
    gestor = await createSyntheticUser(org, "gestor@v5.test", "member");
    await comPerfil(gestor, "gestor-comercial");
    desativado = await createSyntheticUser(org, "desativado@v5.test", "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", desativado.id)
      .execute();
    preVendas = await createSyntheticUser(org, "prevendas@v5.test", "member");
    await comPerfil(preVendas, "pre-vendas");
    semPerfil = await createSyntheticUser(org, "semperfil@v5.test", "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: null })
      .where("id", "=", semPerfil.id)
      .execute();

    // CRM-VIDEO5b: org_admin COM perfil comercial entra; Diretor sem org_admin continua fora.
    adminDiretor = await createSyntheticUser(org, "admin-diretor@v5.test", "org_admin");
    await comPerfil(adminDiretor, "diretor-comercial");
    diretorSemAdmin = await createSyntheticUser(org, "diretor@v5.test", "member");
    await comPerfil(diretorSemAdmin, "diretor-comercial");

    usersTeams = new UsersTeamsService(
      getAppDb(),
      null as never,
      null as never,
      null as never,
      null as never,
    );
    sino = new NotificationsService(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("D9: a lista de dono de oportunidade não tem desativado nem conta sem perfil comercial, e tem os vendedores", async () => {
    const ids = (await usersTeams.listUsers(tenantOf(org, admin), { eligibleOwner: true })).map(
      (u) => u.id,
    );
    expect(ids).toContain(vendedor.id);
    expect(ids).toContain(gestor.id);
    // CRM-VIDEO5b: Administrador técnico (sem perfil comercial) NÃO pode ser dono...
    expect(ids).not.toContain(admin.id);
    // ...mas o Administrador que também é Diretor comercial pode; Diretor sem Administrador, não.
    expect(ids).toContain(adminDiretor.id);
    expect(ids).not.toContain(diretorSemAdmin.id);
    expect(ids).not.toContain(desativado.id);
    expect(ids).not.toContain(preVendas.id);
    expect(ids).not.toContain(semPerfil.id);
  });

  it("D9: a lista de ATRIBUÍVEIS genérica (agenda, tarefas) não mudou", async () => {
    const ids = (await usersTeams.listUsers(tenantOf(org, admin), { assignable: true })).map(
      (u) => u.id,
    );
    expect(ids).toContain(preVendas.id);
    expect(ids).toContain(semPerfil.id);
    expect(ids).not.toContain(desativado.id);
  });

  it("D10a: marca um aviso como lido e depois todos — como Administrador e como vendedor", async () => {
    for (const quem of [admin, vendedor]) {
      for (let i = 0; i < 3; i++) {
        await getMigratorDb()
          .insertInto("notifications")
          .values({
            organization_id: org.id,
            user_id: quem.id,
            kind: "sla",
            title: `Aviso ${i}`,
            route: "/app/today",
          })
          .execute();
      }
    }
    const ctx = tenantOf(org, admin);
    const antes = await sino.list(ctx, admin.email);
    expect(antes.filter((n) => !n.readAt)).toHaveLength(3);

    await sino.markRead(ctx, admin.email, antes[0]!.id);
    const meio = await sino.list(ctx, admin.email);
    expect(meio.filter((n) => !n.readAt)).toHaveLength(2);
    const dataDaPrimeira = meio.find((n) => n.id === antes[0]!.id)!.readAt;

    const resposta = await sino.markAllRead(ctx, admin.email);
    expect(resposta.marked).toBe(2);
    const depois = await sino.list(ctx, admin.email);
    expect(depois.every((n) => n.readAt)).toBe(true);
    // a data da primeira leitura não é reescrita
    expect(depois.find((n) => n.id === antes[0]!.id)!.readAt).toEqual(dataDaPrimeira);
    // o aviso do OUTRO usuário não foi tocado
    const doVendedor = await sino.list(tenantOf(org, vendedor), vendedor.email);
    expect(doVendedor.filter((n) => !n.readAt)).toHaveLength(3);
  });

  it("D10b: aviso de oportunidade renomeada mostra o nome atual; o banco guarda o título antigo", async () => {
    const empresa = await createSyntheticCompany(org, "Empresa V5");
    const etapa = await createSyntheticPipelineStage(org);
    const opId = await createSyntheticOpportunity(org, empresa, etapa, "[HML63] Opp IA");
    // O sino só atualiza o nome de negócio que a pessoa alcança (R5-02): é de alguém da equipe.
    const equipe = await getMigratorDb()
      .insertInto("teams")
      .values({ organization_id: org.id, name: "Equipe V5", manager_user_id: gestor.id })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .updateTable("users")
      .set({ team_id: equipe.id })
      .where("id", "=", vendedor.id)
      .execute();
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: vendedor.id })
      .where("id", "=", opId)
      .execute();
    const tituloGravado = tituloDoMarco("assigned", "[HML63] Opp IA");
    await getMigratorDb()
      .insertInto("notifications")
      .values({
        organization_id: org.id,
        user_id: gestor.id,
        kind: "presales_demand",
        title: tituloGravado,
        route: `/app/opportunities/${opId}?tab=propostas`,
        source_table: "presales_demands",
      })
      .execute();
    await getMigratorDb()
      .insertInto("notifications")
      .values({
        organization_id: org.id,
        user_id: gestor.id,
        kind: "sla",
        title: "Título livre sem molde",
        route: `/app/opportunities/${opId}`,
      })
      .execute();
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ name: "Análise do edital de serviços" })
      .where("id", "=", opId)
      .execute();

    const lista = await sino.list(tenantOf(org, gestor), gestor.email);
    expect(lista.map((n) => n.title)).toContain(
      "Pré-vendas assumiu a demanda de Análise do edital de serviços",
    );
    expect(lista.map((n) => n.title)).toContain("Título livre sem molde");
    const linha = await getMigratorDb()
      .selectFrom("notifications")
      .select("title")
      .where("user_id", "=", gestor.id)
      .where("source_table", "=", "presales_demands")
      .executeTakeFirstOrThrow();
    expect(linha.title).toBe(tituloGravado); // nada reescrito no banco
  });
});
