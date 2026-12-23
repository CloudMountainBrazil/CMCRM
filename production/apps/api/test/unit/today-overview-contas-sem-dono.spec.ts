import { afterAll, describe, expect, it, vi } from "vitest";
import { sql } from "kysely";
import { TodayOverviewService } from "../../src/modules/today/today-overview.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * **Obra 1 (dono da conta, 16/11/2026) — 8º contador "Contas sem dono" do Meu Dia.**
 *
 * Prova no banco de teste real: quem tem `companies.owner.queue` recebe `pending.contasSemDono`
 * (total + 5 mais recentes + `podeAtribuir`); quem não tem não recebe a chave (a tela mostra 7
 * contadores); o bloco oculto não é nem consultado; uma organização não enxerga as contas da
 * outra; e a falha da consulta vira `blockErrors.contas_sem_dono` sem derrubar o resto.
 */
describe("TodayOverviewService — contasSemDono (Obra 1, 8º contador)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  function buildService(preferences: { hiddenBlocks: string[] } = { hiddenBlocks: [] }) {
    const empty = vi.fn().mockResolvedValue([]);
    return new TodayOverviewService(
      getAppDb(),
      {
        getMetrics: vi.fn().mockResolvedValue({
          pipelineOwned: { value: 0, currency: "BRL", trend: "neutro", sparkline: [], funnel: [] },
          avgResponseTimeHours: { value: 0, trend: "neutro", sparkline: [] },
          aiRecommendationApprovalRate: { value: 0, trend: "neutro", sparkline: [] },
          stakeholderCoverage: { coveredCount: 0, totalCount: 0 },
          generatedAt: new Date().toISOString(),
        }),
        getRecommendations: empty,
      } as never,
      { get: vi.fn().mockResolvedValue(preferences) } as never,
      {
        get: vi.fn().mockResolvedValue({
          lines: [],
          status: "sem_briefing",
          generatedAt: null,
          runId: null,
          errorMessage: null,
        }),
      } as never,
      { list: empty } as never,
      {
        listMyDay: vi
          .fn()
          .mockResolvedValue({ overdue: [], dueToday: [], generatedAt: new Date().toISOString() }),
      } as never,
      { listToday: empty } as never,
      { list: empty } as never,
      { list: empty } as never,
      { list: empty } as never,
      { forecast: empty } as never,
      { listPendingForToday: empty } as never,
    );
  }

  /** `n` contas sem dono, da mais antiga (`Conta 1`) para a mais recente (`Conta n`). */
  async function seedOwnerless(org: SyntheticOrg, n: number): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 1; i <= n; i += 1) {
      const id = await createSyntheticCompany(org, `Conta ${i}`);
      const antiguidade = `${n - i} minutes`;
      await getMigratorDb()
        .updateTable("companies")
        .set({ created_at: sql`now() - ${antiguidade}::interval` as never })
        .where("id", "=", id)
        .execute();
      ids.push(id);
    }
    return ids;
  }

  it("com `queue`: total de TODAS as sem dono, 5 itens do mais novo para o mais antigo, sem arquivada nem com dono", async () => {
    const org = await createSyntheticOrg("obra1-f3-queue");
    const user = await createSyntheticUser(org, "exec@obra1-f3-queue.test");
    await assignProfileBySlug(org, user.id, "executivo-comercial");
    const ids = await seedOwnerless(org, 7);
    const archived = await createSyntheticCompany(org, "Arquivada");
    await getMigratorDb()
      .updateTable("companies")
      .set({ archived_at: sql`now()` as never })
      .where("id", "=", archived)
      .execute();
    const owned = await createSyntheticCompany(org, "Com dono");
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: user.id })
      .where("id", "=", owned)
      .execute();

    const overview = await buildService().getOverview(tenantOf(org, user), user.email);

    const bloco = overview.pending.contasSemDono;
    expect(bloco?.total).toBe(7);
    expect(bloco?.itens).toHaveLength(5);
    expect(bloco?.itens.map((item) => item.id)).toEqual([...ids].reverse().slice(0, 5));
    expect(bloco?.itens[0]).toEqual(
      expect.objectContaining({ name: "Conta 7", origin: null, createdAt: expect.any(String) }),
    );
    expect(bloco?.podeAtribuir).toBe(true);
    expect(overview.blockErrors.contas_sem_dono).toBeUndefined();

    await deleteSyntheticOrg(org.id);
  });

  it("sem `queue` (pré-vendas): a chave não existe, mesmo com contas sem dono — são 7 contadores", async () => {
    const org = await createSyntheticOrg("obra1-f3-semqueue");
    const user = await createSyntheticUser(org, "pv@obra1-f3-semqueue.test");
    await assignProfileBySlug(org, user.id, "pre-vendas");
    await seedOwnerless(org, 3);

    const overview = await buildService().getOverview(tenantOf(org, user), user.email);

    expect(overview.pending.contasSemDono).toBeUndefined();
    expect("contasSemDono" in overview.pending).toBe(false);

    await deleteSyntheticOrg(org.id);
  });

  it("`queue` sem `business.write`: vê a fila em modo leitura (`podeAtribuir: false`)", async () => {
    const org = await createSyntheticOrg("obra1-f3-leitura");
    const user = await createSyntheticUser(org, "leitor@obra1-f3-leitura.test");
    const profile = await getMigratorDb()
      .insertInto("permission_profiles")
      .values({
        organization_id: org.id,
        slug: "so-fila",
        name: "Só a fila",
        job_role: "outro",
        capabilities: JSON.stringify(["companies.owner.queue"]),
        is_system: false,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: profile.id })
      .where("id", "=", user.id)
      .execute();
    await seedOwnerless(org, 2);

    const overview = await buildService().getOverview(tenantOf(org, user), user.email);

    expect(overview.pending.contasSemDono).toEqual(
      expect.objectContaining({ total: 2, podeAtribuir: false }),
    );

    await deleteSyntheticOrg(org.id);
  });

  it("org_admin (papel estrutural, sem perfil) vê o bloco e pode atribuir", async () => {
    const org = await createSyntheticOrg("obra1-f3-admin");
    const user = await createSyntheticUser(org, "admin@obra1-f3-admin.test", "org_admin");
    await seedOwnerless(org, 1);

    const overview = await buildService().getOverview(tenantOf(org, user), user.email);

    expect(overview.pending.contasSemDono).toEqual(
      expect.objectContaining({ total: 1, podeAtribuir: true }),
    );

    await deleteSyntheticOrg(org.id);
  });

  it("bloco oculto pelo usuário: a chave continua (é ela que diz que atende a fila); esconder é da tela", async () => {
    const org = await createSyntheticOrg("obra1-f3-oculto");
    const user = await createSyntheticUser(org, "exec@obra1-f3-oculto.test");
    await assignProfileBySlug(org, user.id, "executivo-comercial");
    await seedOwnerless(org, 2);

    const overview = await buildService({ hiddenBlocks: ["contas_sem_dono"] }).getOverview(
      tenantOf(org, user),
      user.email,
    );

    expect(overview.preferences.hiddenBlocks).toEqual(["contas_sem_dono"]);
    expect(overview.pending.contasSemDono?.total).toBe(2);

    await deleteSyntheticOrg(org.id);
  });

  it("isolamento: cada organização conta só as suas contas sem dono", async () => {
    const orgA = await createSyntheticOrg("obra1-f3-iso-a");
    const orgB = await createSyntheticOrg("obra1-f3-iso-b");
    const userA = await createSyntheticUser(orgA, "exec@obra1-f3-iso-a.test");
    const userB = await createSyntheticUser(orgB, "exec@obra1-f3-iso-b.test");
    await assignProfileBySlug(orgA, userA.id, "executivo-comercial");
    await assignProfileBySlug(orgB, userB.id, "executivo-comercial");
    await seedOwnerless(orgA, 2);
    const idsB = await seedOwnerless(orgB, 6);

    const service = buildService();
    const a = await service.getOverview(tenantOf(orgA, userA), userA.email);
    const b = await service.getOverview(tenantOf(orgB, userB), userB.email);

    expect(a.pending.contasSemDono?.total).toBe(2);
    expect(a.pending.contasSemDono?.itens.some((item) => idsB.includes(item.id))).toBe(false);
    expect(b.pending.contasSemDono?.total).toBe(6);
    expect(b.pending.contasSemDono?.itens).toHaveLength(5);

    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
  });

  it("consulta quebrada: `blockErrors.contas_sem_dono` diz o que faltou e o resto da central chega", async () => {
    const org = await createSyntheticOrg("obra1-f3-falha");
    const user = await createSyntheticUser(org, "exec@obra1-f3-falha.test");
    await assignProfileBySlug(org, user.id, "executivo-comercial");
    const service = buildService();
    vi.spyOn(service as never, "readOwnerlessCompanies").mockRejectedValue(
      new Error("falha real na consulta"),
    );

    const overview = await service.getOverview(tenantOf(org, user), user.email);

    expect(overview.pending.contasSemDono).toBeUndefined();
    expect(overview.blockErrors.contas_sem_dono).toContain("as contas sem responsável");
    expect(overview.blockErrors.pendencias).toBeUndefined();
    expect(overview.pending.approvals).toEqual([]);

    await deleteSyntheticOrg(org.id);
  });
});
