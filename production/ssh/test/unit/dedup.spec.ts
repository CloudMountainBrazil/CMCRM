import { afterAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { DedupService } from "../../src/modules/dedup/dedup.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticTask,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  linkSyntheticCompanyPerson,
  tenantOf,
  withTenant,
} from "../helpers/test-db.js";

/**
 * doc 14 Fase 7 — testes reais (banco de teste real, nunca mock) da frente mais sensível
 * desta fase: deduplicação assistida. "É fácil esquecer uma FK, e só um teste real pega
 * isso" (prompt desta fase) — por isso o teste de merge cria um vínculo real em CADA tabela
 * filha conhecida e confere, depois do merge, que TODAS migraram para o vencedor.
 */
describe("DedupService (doc 14 Fase 7)", () => {
  const dedup = new DedupService(getAppDb());

  async function setupOrg(prefix: string) {
    const newOrg = await createSyntheticOrg(prefix);
    const newUser = await createSyntheticUser(newOrg, `admin@${prefix}.test`, "org_admin");
    return { newOrg, newUser };
  }

  afterAll(async () => {
    await closeTestDbConnections();
  });

  // ===============================================================================================
  describe("candidatos — heurística determinística", () => {
    it("CNPJ normalizado igual gera candidato 'cnpj_igual', mesmo com máscara diferente", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-dedup-cnpj");
      const aId = await createSyntheticCompany(newOrg, "Acme Sistemas", {
        taxId: "12.345.678/0001-90",
      });
      const bId = await createSyntheticCompany(newOrg, "Acme Sistemas Ltda", {
        taxId: "12345678000190",
      });

      const candidates = await dedup.companyDedupCandidates(tenantOf(newOrg, newUser));
      const pair = candidates.find(
        (c) => new Set([c.a.id, c.b.id]).has(aId) && new Set([c.a.id, c.b.id]).has(bId),
      );
      expect(pair).toBeDefined();
      expect(pair?.reason).toBe("cnpj_igual");

      await deleteSyntheticOrg(newOrg.id);
    });

    it("nomes muito similares sem CNPJ geram candidato 'nome_similar' com score > 0.6", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-dedup-nome");
      const aId = await createSyntheticCompany(newOrg, "Distribuidora Central do Brasil");
      const bId = await createSyntheticCompany(newOrg, "Distribuidora Central Brasil");

      const candidates = await dedup.companyDedupCandidates(tenantOf(newOrg, newUser));
      const pair = candidates.find(
        (c) => new Set([c.a.id, c.b.id]).has(aId) && new Set([c.a.id, c.b.id]).has(bId),
      );
      expect(pair).toBeDefined();
      expect(pair?.reason).toBe("nome_similar");
      expect(pair!.score!).toBeGreaterThan(0.6);

      await deleteSyntheticOrg(newOrg.id);
    });

    it("nomes claramente diferentes NÃO geram candidato", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-dedup-diff");
      const aId = await createSyntheticCompany(newOrg, "Padaria Sol Nascente");
      const bId = await createSyntheticCompany(newOrg, "Consultoria Jurídica Andrade");

      const candidates = await dedup.companyDedupCandidates(tenantOf(newOrg, newUser));
      const pair = candidates.find(
        (c) => new Set([c.a.id, c.b.id]).has(aId) && new Set([c.a.id, c.b.id]).has(bId),
      );
      expect(pair).toBeUndefined();

      await deleteSyntheticOrg(newOrg.id);
    });

    it("pessoas: e-mail igual gera candidato mesmo em empresas diferentes", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-dedup-email");
      const companyOne = await createSyntheticCompany(newOrg, "Empresa Um");
      const companyTwo = await createSyntheticCompany(newOrg, "Empresa Dois");
      const aId = await createSyntheticPerson(newOrg, "Maria Silva", ["maria@exemplo.com"]);
      const bId = await createSyntheticPerson(newOrg, "Maria S.", ["MARIA@exemplo.com"]);
      await linkSyntheticCompanyPerson(newOrg, companyOne, aId);
      await linkSyntheticCompanyPerson(newOrg, companyTwo, bId);

      const candidates = await dedup.personDedupCandidates(tenantOf(newOrg, newUser));
      const pair = candidates.find(
        (c) => new Set([c.a.id, c.b.id]).has(aId) && new Set([c.a.id, c.b.id]).has(bId),
      );
      expect(pair).toBeDefined();
      expect(pair?.reason).toBe("email_igual");

      await deleteSyntheticOrg(newOrg.id);
    });

    it("pessoas: nome similar SEM empresa em comum não gera candidato (nunca sugere merge entre empresas diferentes)", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-dedup-pessoa-diff-empresa");
      const companyOne = await createSyntheticCompany(newOrg, "Empresa Alfa");
      const companyTwo = await createSyntheticCompany(newOrg, "Empresa Beta");
      const aId = await createSyntheticPerson(newOrg, "Roberto Carlos Nascimento");
      const bId = await createSyntheticPerson(newOrg, "Roberto Carlos Nascimento Filho");
      await linkSyntheticCompanyPerson(newOrg, companyOne, aId);
      await linkSyntheticCompanyPerson(newOrg, companyTwo, bId);

      const candidates = await dedup.personDedupCandidates(tenantOf(newOrg, newUser));
      const pair = candidates.find(
        (c) => new Set([c.a.id, c.b.id]).has(aId) && new Set([c.a.id, c.b.id]).has(bId),
      );
      expect(pair).toBeUndefined();

      await deleteSyntheticOrg(newOrg.id);
    });

    it("pessoas: nome similar NA MESMA empresa gera candidato 'nome_similar'", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-dedup-pessoa-mesma-empresa");
      const companyId = await createSyntheticCompany(newOrg, "Empresa Gama");
      const aId = await createSyntheticPerson(newOrg, "Fernanda Oliveira Santos");
      const bId = await createSyntheticPerson(newOrg, "Fernanda Oliveira Santo");
      await linkSyntheticCompanyPerson(newOrg, companyId, aId);
      await linkSyntheticCompanyPerson(newOrg, companyId, bId);

      const candidates = await dedup.personDedupCandidates(tenantOf(newOrg, newUser));
      const pair = candidates.find(
        (c) => new Set([c.a.id, c.b.id]).has(aId) && new Set([c.a.id, c.b.id]).has(bId),
      );
      expect(pair).toBeDefined();
      expect(pair?.reason).toBe("nome_similar");

      await deleteSyntheticOrg(newOrg.id);
    });
  });

  // ===============================================================================================
  describe("merge — reatribuição de FK, mescla de campos, snapshot", () => {
    it("reatribui TODAS as FKs filhas conhecidas para o vencedor (empresa)", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-merge-fks");
      const winnerId = await createSyntheticCompany(newOrg, "Vencedora Ltda");
      const loserId = await createSyntheticCompany(newOrg, "Perdedora Ltda");
      const pipelineStage = await createSyntheticPipelineStage(newOrg);
      const opportunityId = await createSyntheticOpportunity(
        newOrg,
        loserId,
        pipelineStage,
        "Negócio da perdedora",
      );
      const taskId = await createSyntheticTask(newOrg, { title: "Ligar", companyId: loserId });
      const personId = await createSyntheticPerson(newOrg, "Contato da perdedora");
      await linkSyntheticCompanyPerson(newOrg, loserId, personId);

      const result = await dedup.merge(
        tenantOf(newOrg, newUser),
        newUser.email,
        "companies",
        winnerId,
        loserId,
      );
      expect(result.mergeId).toBeDefined();

      const db = getAppDb();
      const [opportunity, task, companyPeopleLink, loserRow, mergeRow] = await withTenant(
        db,
        tenantOf(newOrg, newUser),
        async (trx) => {
          const opp = await trx
            .selectFrom("opportunities")
            .select("company_id")
            .where("id", "=", opportunityId)
            .executeTakeFirst();
          const tsk = await trx
            .selectFrom("tasks")
            .select("company_id")
            .where("id", "=", taskId)
            .executeTakeFirst();
          const link = await trx
            .selectFrom("company_people")
            .select(["company_id", "person_id"])
            .where("person_id", "=", personId)
            .executeTakeFirst();
          const loser = await trx
            .selectFrom("companies")
            .select("id")
            .where("id", "=", loserId)
            .executeTakeFirst();
          const merge = await trx
            .selectFrom("entity_merges")
            .selectAll()
            .where("id", "=", result.mergeId)
            .executeTakeFirst();
          return [opp, tsk, link, loser, merge];
        },
      );

      expect(opportunity?.company_id).toBe(winnerId);
      expect(task?.company_id).toBe(winnerId);
      expect(companyPeopleLink?.company_id).toBe(winnerId);
      expect(loserRow).toBeUndefined(); // perdedor apagado
      expect(mergeRow).toBeDefined();
      expect((mergeRow!.loser_snapshot as { id: string }).id).toBe(loserId);

      await deleteSyntheticOrg(newOrg.id);
    });

    it("mescla campo vazio do vencedor com o valor do perdedor, e preserva campo já preenchido", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-merge-campos");
      // domain vazio no vencedor -> recebe do perdedor; sector preenchido no vencedor -> mantém
      const winnerId = await createSyntheticCompany(newOrg, "Vencedora Campos", {
        sector: "Tecnologia",
      });
      const loserId = await createSyntheticCompany(newOrg, "Perdedora Campos", {
        domain: "perdedora.com.br",
        sector: "Financeiro",
      });

      await dedup.merge(tenantOf(newOrg, newUser), newUser.email, "companies", winnerId, loserId);

      const winnerAfter = await withTenant(getAppDb(), tenantOf(newOrg, newUser), (trx) =>
        trx
          .selectFrom("companies")
          .selectAll()
          .where("id", "=", winnerId)
          .executeTakeFirstOrThrow(),
      );
      expect(winnerAfter.domain).toBe("perdedora.com.br");
      expect(winnerAfter.sector).toBe("Tecnologia");

      await deleteSyntheticOrg(newOrg.id);
    });

    it("descarta vínculo redundante de company_people quando o vencedor já tem a mesma pessoa (sem violar a PK composta)", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-merge-cp-conflito");
      const winnerId = await createSyntheticCompany(newOrg, "Vencedora CP");
      const loserId = await createSyntheticCompany(newOrg, "Perdedora CP");
      const personId = await createSyntheticPerson(newOrg, "Pessoa compartilhada");
      await linkSyntheticCompanyPerson(newOrg, winnerId, personId);
      await linkSyntheticCompanyPerson(newOrg, loserId, personId);

      await expect(
        dedup.merge(tenantOf(newOrg, newUser), newUser.email, "companies", winnerId, loserId),
      ).resolves.toBeDefined();

      const links = await withTenant(getAppDb(), tenantOf(newOrg, newUser), (trx) =>
        trx.selectFrom("company_people").selectAll().where("person_id", "=", personId).execute(),
      );
      expect(links).toHaveLength(1);
      expect(links[0]!.company_id).toBe(winnerId);

      await deleteSyntheticOrg(newOrg.id);
    });

    it("transação é atômica: uma falha no meio reverte tudo (nenhuma reatribuição parcial fica gravada)", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-merge-atomico");
      const winnerId = await createSyntheticCompany(newOrg, "Vencedora Atomic");
      const loserId = await createSyntheticCompany(newOrg, "Perdedora Atomic");
      const pipelineStage = await createSyntheticPipelineStage(newOrg);
      const opportunityId = await createSyntheticOpportunity(
        newOrg,
        loserId,
        pipelineStage,
        "Negócio que não pode migrar",
      );

      const db = getAppDb();
      await expect(
        withTenant(db, tenantOf(newOrg, newUser), async (trx) => {
          // Reproduz o mesmo primeiro passo real do merge (reatribuição de opportunities.company_id)...
          await trx
            .updateTable("opportunities")
            .set({ company_id: winnerId })
            .where("company_id", "=", loserId)
            .execute();
          // ...e então força uma falha real antes do commit, para provar que o Postgres desfaz
          // a transação inteira (não só "por padrão" — precisa mesmo estourar aqui).
          await sql`select 1/0`.execute(trx);
        }),
      ).rejects.toThrow();

      const opportunityAfter = await withTenant(db, tenantOf(newOrg, newUser), (trx) =>
        trx
          .selectFrom("opportunities")
          .select("company_id")
          .where("id", "=", opportunityId)
          .executeTakeFirstOrThrow(),
      );
      expect(opportunityAfter.company_id).toBe(loserId); // não migrou — rollback real

      await deleteSyntheticOrg(newOrg.id);
    });
  });

  // ===============================================================================================
  describe("undo", () => {
    it("recria o perdedor com o MESMO id e reverte só as FKs salvas naquele merge", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-undo");
      const winnerId = await createSyntheticCompany(newOrg, "Vencedora Undo", {
        sector: "Original",
      });
      const loserId = await createSyntheticCompany(newOrg, "Perdedora Undo", {
        domain: "perdedora-undo.com",
      });
      const pipelineStage = await createSyntheticPipelineStage(newOrg);
      const opportunityId = await createSyntheticOpportunity(
        newOrg,
        loserId,
        pipelineStage,
        "Negócio a reverter",
      );

      const { mergeId } = await dedup.merge(
        tenantOf(newOrg, newUser),
        newUser.email,
        "companies",
        winnerId,
        loserId,
      );

      // Depois do merge (ANTES do undo), o vencedor ganha uma oportunidade NOVA — não deve
      // voltar ao perdedor no undo (só os ids salvos NAQUELE merge revertem).
      const newOpportunityId = await createSyntheticOpportunity(
        newOrg,
        winnerId,
        pipelineStage,
        "Negócio novo, pós-merge",
      );

      await dedup.undo(tenantOf(newOrg, newUser), newUser.email, mergeId);

      const db = getAppDb();
      const [loserAfterUndo, opportunityAfterUndo, newOpportunityAfterUndo, mergeRow] =
        await withTenant(db, tenantOf(newOrg, newUser), async (trx) => {
          const loser = await trx
            .selectFrom("companies")
            .selectAll()
            .where("id", "=", loserId)
            .executeTakeFirst();
          const opp = await trx
            .selectFrom("opportunities")
            .select("company_id")
            .where("id", "=", opportunityId)
            .executeTakeFirstOrThrow();
          const newOpp = await trx
            .selectFrom("opportunities")
            .select("company_id")
            .where("id", "=", newOpportunityId)
            .executeTakeFirstOrThrow();
          const merge = await trx
            .selectFrom("entity_merges")
            .selectAll()
            .where("id", "=", mergeId)
            .executeTakeFirstOrThrow();
          return [loser, opp, newOpp, merge];
        });

      expect(loserAfterUndo?.id).toBe(loserId); // mesmo id original
      expect(loserAfterUndo?.domain).toBe("perdedora-undo.com");
      expect(opportunityAfterUndo.company_id).toBe(loserId); // revertido
      expect(newOpportunityAfterUndo.company_id).toBe(winnerId); // NÃO revertido — referência nova pós-merge
      expect(mergeRow.undone_at).not.toBeNull();

      await deleteSyntheticOrg(newOrg.id);
    });

    it("recusa desfazer um merge que já foi desfeito", async () => {
      const { newOrg, newUser } = await setupOrg("fase07-undo-duplo");
      const winnerId = await createSyntheticCompany(newOrg, "Vencedora Undo2");
      const loserId = await createSyntheticCompany(newOrg, "Perdedora Undo2");

      const { mergeId } = await dedup.merge(
        tenantOf(newOrg, newUser),
        newUser.email,
        "companies",
        winnerId,
        loserId,
      );
      await dedup.undo(tenantOf(newOrg, newUser), newUser.email, mergeId);

      await expect(dedup.undo(tenantOf(newOrg, newUser), newUser.email, mergeId)).rejects.toThrow();

      await deleteSyntheticOrg(newOrg.id);
    });
  });
});
