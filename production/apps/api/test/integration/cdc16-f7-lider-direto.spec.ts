import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "db";
import { resolverLiderDireto } from "../../src/modules/presales/presales-lifecycle.js";
import {
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F7 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (D18) — QUEM aprova o
 * cancelamento.
 *
 * É a única regra desta frente que decide se uma pessoa pode desfazer o trabalho de outra, e ela
 * só fica provada com banco real: as três respostas saem de `users.team_id`,
 * `teams.manager_user_id` e `users.role`, que são três tabelas e duas chaves estrangeiras. Um
 * teste com objetos falsos provaria o `if`, e não a regra.
 *
 * O terceiro caso é o que a leitura apressada esquece: quem É o gerente da própria equipe não
 * aprova o próprio pedido.
 *
 * A consulta roda pelo pool da APLICAÇÃO (`getAppDb`), e não pelo do migrador, e isso é parte do
 * que está sendo provado: `resolverLiderDireto` não filtra por `organization_id` — quem a recorta
 * é a RLS, como em todo o resto do produto. Com o pool do migrador ela encontraria o
 * administrador de OUTRA organização, e o teste passaria mentindo. Foi o que aconteceu na
 * primeira execução, e é por isso que este parágrafo existe.
 */
describe("cdc16 F7: o líder direto que aprova o cancelamento (D18)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let gerente: SyntheticUser;
  let vendedor: SyntheticUser;
  let avulso: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("cdc16-f7-lider");
    admin = await createSyntheticUser(org, `admin-${org.slug}@teste.invalid`, "org_admin");
    gerente = await createSyntheticUser(org, `gerente-${org.slug}@teste.invalid`);
    vendedor = await createSyntheticUser(org, `vendedor-${org.slug}@teste.invalid`);
    avulso = await createSyntheticUser(org, `avulso-${org.slug}@teste.invalid`);

    const equipe = await createSyntheticTeam(org, "Equipe de teste", gerente.id);
    await assignUserToTeam(vendedor.id, equipe);
    await assignUserToTeam(gerente.id, equipe);
  }, 60_000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("o vendedor de uma equipe com gerente é aprovado pelo GERENTE", async () => {
    const lider = await withTenant(getAppDb(), tenantOf(org, vendedor), (trx) =>
      resolverLiderDireto(trx, vendedor.id),
    );
    expect(lider.userId).toBe(gerente.id);
    expect(lider.kind).toBe("team_manager");
  });

  it("quem não está em equipe nenhuma cai no ADMINISTRADOR (D18, segunda metade)", async () => {
    const lider = await withTenant(getAppDb(), tenantOf(org, avulso), (trx) =>
      resolverLiderDireto(trx, avulso.id),
    );
    expect(lider.userId).toBe(admin.id);
    expect(lider.kind).toBe("org_admin");
  });

  it("o próprio GERENTE da equipe não aprova o próprio pedido — vai ao administrador", async () => {
    const lider = await withTenant(getAppDb(), tenantOf(org, gerente), (trx) =>
      resolverLiderDireto(trx, gerente.id),
    );
    // Devolver o solicitante aqui transformaria a "aprovação do líder direto" num clique a mais
    // para quem já podia tudo — que é o oposto do que a D18 existe para fazer.
    expect(lider.userId).not.toBe(gerente.id);
    expect(lider.userId).toBe(admin.id);
    expect(lider.kind).toBe("org_admin");
  });

  it("uma equipe SEM gerente também cai no administrador", async () => {
    const semGerente = await createSyntheticTeam(org, "Equipe sem gerente");
    const orfao = await createSyntheticUser(org, `orfao-${org.slug}@teste.invalid`);
    await assignUserToTeam(orfao.id, semGerente);
    const lider = await withTenant(getAppDb(), tenantOf(org, orfao), (trx) =>
      resolverLiderDireto(trx, orfao.id),
    );
    expect(lider.userId).toBe(admin.id);
    expect(lider.kind).toBe("org_admin");
  });

  it("sem NINGUÉM elegível, devolve nulo — e a rota recusa em vez de aprovar sozinha", async () => {
    const sozinho = await createSyntheticOrg("cdc16-f7-sozinho");
    try {
      const unico = await createSyntheticUser(
        sozinho,
        `unico-${sozinho.slug}@teste.invalid`,
        "org_admin",
      );
      const lider = await withTenant(getAppDb(), tenantOf(sozinho, unico), (trx) =>
        resolverLiderDireto(trx, unico.id),
      );
      // "sempre com aprovação do líder direto" não admite exceção silenciosa: sem aprovador, o
      // pedido não nasce.
      expect(lider.userId).toBeNull();
    } finally {
      await deleteSyntheticOrg(sozinho.id);
    }
  });
});
