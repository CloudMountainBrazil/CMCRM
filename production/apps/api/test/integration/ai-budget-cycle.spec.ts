import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addBudgetUsage, currentBudgetUsage, reconcileBudgetWithHeartbeat, withTenant } from "db";
import { AiBillingCardService } from "../../src/modules/billing/ai-billing-card.service.js";
import type { PlatformOperationsService } from "../../src/modules/platform-operations/platform-operations.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * Contrato f4-cmcrm-r6f — orçamento de IA pelo CICLO de cobrança do CMSaaS, contra o banco de
 * teste real: (a) execuções do ciclo anterior não contam; (b) a virada do ciclo zera;
 * (c) `sistema:*` pelo proxy soma; (d) correção do heartbeat (para cima, e a regra para baixo).
 *
 * `platform_installation_status` é singleton e global: o spec grava o ciclo que quer e RESTAURA
 * o que havia no `afterAll`.
 */
const DAY = 86_400_000;
const AGORA = Date.now();
const cicloIniciadoHa = (dias: number) => ({
  cycle_start: new Date(AGORA - dias * DAY).toISOString(),
  next_due_date: new Date(AGORA + (30 - dias) * DAY).toISOString(),
  billing_due_day: 10,
});
const chaveDe = (iso: string) => iso.slice(0, 10);

describe("orçamento de IA pelo ciclo (r6f)", () => {
  let org: SyntheticOrg;
  let anterior: { existia: boolean; ia_kb_billing: unknown };
  const migrator = getMigratorDb();
  const app = getAppDb();

  async function gravarCiclo(ciclo: Record<string, unknown> | null) {
    await migrator
      .insertInto("platform_installation_status")
      .values({ id: "singleton", ia_kb_billing: ciclo ? JSON.stringify(ciclo) : (null as never) })
      .onConflict((oc) =>
        oc
          .column("id")
          .doUpdateSet({ ia_kb_billing: ciclo ? JSON.stringify(ciclo) : (null as never) }),
      )
      .execute();
  }
  async function run(values: Record<string, unknown>) {
    await migrator
      .insertInto("ai_runs")
      .values({ organization_id: org.id, status: "concluido", ...values } as never)
      .execute();
  }
  async function limpar() {
    await migrator.deleteFrom("ai_runs").where("organization_id", "=", org.id).execute();
    await migrator
      .updateTable("organizations")
      .set({ ai_current_month_usage_usd: "0", ai_current_month_key: "x" })
      .where("id", "=", org.id)
      .execute();
  }
  const usoGravado = async () =>
    Number(
      (
        await migrator
          .selectFrom("organizations")
          .select("ai_current_month_usage_usd as u")
          .where("id", "=", org.id)
          .executeTakeFirstOrThrow()
      ).u,
    );
  const cartao = (ciclo: unknown) =>
    new AiBillingCardService(app, {
      getIaKbBillingSnapshot: async () => ({ ia_kb_billing: ciclo }),
    } as unknown as PlatformOperationsService).getCard(tenantOf(org));

  beforeAll(async () => {
    org = await createSyntheticOrg("r6f-budget");
    const row = await migrator
      .selectFrom("platform_installation_status")
      .select("ia_kb_billing")
      .where("id", "=", "singleton")
      .executeTakeFirst();
    anterior = { existia: row !== undefined, ia_kb_billing: row?.ia_kb_billing ?? null };
  });

  afterAll(async () => {
    if (!anterior.existia) {
      await migrator
        .deleteFrom("platform_installation_status")
        .where("id", "=", "singleton")
        .execute();
    } else {
      await migrator
        .updateTable("platform_installation_status")
        .set({
          ia_kb_billing:
            anterior.ia_kb_billing === null
              ? (null as never)
              : JSON.stringify(anterior.ia_kb_billing),
        })
        .where("id", "=", "singleton")
        .execute();
    }
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("(a) o cartão e o acumulador não contam execuções do ciclo anterior", async () => {
    await limpar();
    const ciclo = cicloIniciadoHa(5);
    await gravarCiclo(ciclo);
    // 1 execução de 2 dias ANTES do início do ciclo (ciclo anterior) e 1 de 1 dia atrás (ciclo atual).
    await run({
      agent_key: "qualidade-crm",
      pricing_source: "proxy",
      cost_usd: "0.400000",
      started_at: new Date(AGORA - 7 * DAY).toISOString(),
    });
    await run({
      agent_key: "qualidade-crm",
      pricing_source: "catalog",
      cost_usd: "0.100000",
      started_at: new Date(AGORA - 1 * DAY).toISOString(),
    });

    const card = await cartao(ciclo);
    expect(card.periodSource).toBe("ciclo");
    expect(card.monthKey).toBe(chaveDe(ciclo.cycle_start));
    expect(card.ownKeyEstimated.totalCostUsd).toBeCloseTo(0.1, 6);
    expect(card.budget.usageTrend?.previousMonthUsageUsd).toBeCloseTo(0.4, 6);

    const uso = await withTenant(app, tenantOf(org), (trx) => currentBudgetUsage(trx, org.id));
    expect(uso.usageUsd).toBeCloseTo(0.1, 6);
    expect(uso.period.key).toBe(chaveDe(ciclo.cycle_start));
  });

  it("(b) a virada do ciclo zera o acumulador (e a chave muda)", async () => {
    await limpar();
    // Acumulador "velho": chave do ciclo anterior, com 5 dólares acumulados.
    await migrator
      .updateTable("organizations")
      .set({ ai_current_month_usage_usd: "5.000000", ai_current_month_key: "2026-01-10" })
      .where("id", "=", org.id)
      .execute();
    await run({
      agent_key: "qualidade-crm",
      pricing_source: "proxy",
      cost_usd: "5.000000",
      started_at: new Date(AGORA - 3 * DAY).toISOString(),
    });
    // O ciclo novo começou há 1 hora: nada do ledger cai nele.
    const ciclo = {
      cycle_start: new Date(AGORA - 3_600_000).toISOString(),
      next_due_date: new Date(AGORA + 29 * DAY).toISOString(),
    };
    await gravarCiclo(ciclo);

    const uso = await withTenant(app, tenantOf(org), (trx) => currentBudgetUsage(trx, org.id));
    expect(uso.rolled).toBe(true);
    expect(uso.usageUsd).toBe(0);
    expect(await usoGravado()).toBe(0);
    const chave = (
      await migrator
        .selectFrom("organizations")
        .select("ai_current_month_key as k")
        .where("id", "=", org.id)
        .executeTakeFirstOrThrow()
    ).k;
    expect(chave).toBe(chaveDe(ciclo.cycle_start));
  });

  it("(c) execução sistema:* pelo proxy soma no acumulador e no cartão sem contar duas vezes", async () => {
    await limpar();
    const ciclo = cicloIniciadoHa(5);
    await gravarCiclo(ciclo);
    // Estabiliza a chave do período no acumulador (primeira leitura do ciclo).
    await withTenant(app, tenantOf(org), (trx) => currentBudgetUsage(trx, org.id));
    // O que `LeadsService`/`PresalesService` passam a fazer: gravar cost_usd = billed_cost_usd,
    // pricing_source 'proxy', e somar ao acumulador.
    await withTenant(app, tenantOf(org), async (trx) => {
      await trx
        .insertInto("ai_runs")
        .values({
          organization_id: org.id,
          status: "concluido",
          agent_key: "sistema:ficha-presales",
          pricing_source: "proxy",
          cost_usd: "0.020000",
        } as never)
        .execute();
      await addBudgetUsage(trx, org.id, 0.02);
    });
    expect(await usoGravado()).toBeCloseTo(0.02, 6);

    const card = await cartao({ ...ciclo, cycle_billed_cost_usd: 0.02 });
    expect(card.viaPlatformProxy.costUsd).toBeCloseTo(0.02, 6);
    expect(card.ownKeyEstimated.systemCostUsd).toBe(0);
    expect(card.totalCostUsd).toBeCloseTo(0.02, 6);
  });

  it("(d) heartbeat corrige para CIMA; para BAIXO só sem execução posterior ao faturado", async () => {
    await limpar();
    const ciclo = cicloIniciadoHa(5);
    await gravarCiclo(ciclo);
    await run({
      agent_key: "qualidade-crm",
      pricing_source: "proxy",
      cost_usd: "0.100000",
      started_at: new Date(AGORA - 2 * DAY).toISOString(),
      finished_at: new Date(AGORA - 2 * DAY).toISOString(),
    });
    const reconciliar = (faturado: number, enviadoEm: Date) =>
      withTenant(app, tenantOf(org), (trx) =>
        reconcileBudgetWithHeartbeat(
          trx,
          org.id,
          { ...ciclo, cycle_billed_cost_usd: faturado },
          enviadoEm,
        ),
      );
    await withTenant(app, tenantOf(org), (trx) => currentBudgetUsage(trx, org.id));
    expect(await usoGravado()).toBeCloseTo(0.1, 6);

    // PARA CIMA: faturado 0.3 > acumulador 0.1.
    const cima = await reconciliar(0.3, new Date(AGORA));
    expect(cima).toMatchObject({ applied: true, after: 0.3 });
    expect(await usoGravado()).toBeCloseTo(0.3, 6);

    // PARA BAIXO COM execução posterior ao instante do faturado: mantém.
    const enviadoAntes = new Date(AGORA - 1 * DAY);
    await run({
      agent_key: "qualidade-crm",
      pricing_source: "proxy",
      cost_usd: "0.000000",
      started_at: new Date(AGORA - 3_600_000).toISOString(),
      finished_at: new Date(AGORA - 3_600_000).toISOString(),
    });
    const manteve = await reconciliar(0.2, enviadoAntes);
    expect(manteve.applied).toBe(false);
    expect(await usoGravado()).toBeCloseTo(0.3, 6);

    // PARA BAIXO SEM execução posterior (heartbeat enviado depois da última execução): desce.
    const desceu = await reconciliar(0.2, new Date(AGORA));
    expect(desceu).toMatchObject({ applied: true, after: 0.2 });
    expect(await usoGravado()).toBeCloseTo(0.2, 6);
  });

  it("sem ciclo conhecido o cartão e o acumulador caem para o mês civil e dizem isso", async () => {
    await limpar();
    await gravarCiclo(null);
    const card = await cartao(null);
    expect(card.periodSource).toBe("mes-civil");
    expect(card.monthKey).toMatch(/^\d{4}-\d{2}$/);
    expect(card.notes.some((n) => n.includes("mês civil"))).toBe(true);
    const uso = await withTenant(app, tenantOf(org), (trx) => currentBudgetUsage(trx, org.id));
    expect(uso.period.source).toBe("mes-civil");
  });

  it("LOTE14/M1: faturado de ciclo encerrado não soma, e o descarte sem assinatura aparece", async () => {
    await limpar();
    const velho = { ...cicloIniciadoHa(45), cycle_billed_cost_usd: 7 };
    const doVelho = await cartao(velho);
    expect(doVelho.platformBilled.billedCostUsd).toBeNull();
    expect(doVelho.totalCostUsd).toBe(0);
    expect(doVelho.notes.join(" ")).toContain("ciclo já encerrado");
    const atual = await cartao({ ...cicloIniciadoHa(5), cycle_billed_cost_usd: 7 });
    expect(atual.platformBilled.billedCostUsd).toBe(7);
    const recusado = await new AiBillingCardService(app, {
      getIaKbBillingSnapshot: async () => ({
        ia_kb_billing: { ...cicloIniciadoHa(5), cycle_billed_cost_usd: 7 },
        ia_kb_billing_refused_at: new Date(AGORA).toISOString(),
      }),
    } as unknown as PlatformOperationsService).getCard(tenantOf(org));
    expect(recusado.notes.join(" ")).toContain("não teve a origem confirmada");
  });
});
