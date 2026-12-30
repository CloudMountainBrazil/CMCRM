import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reservadorDeSaldoDeIa, type SaldoReservado } from "db";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** R2-13: liquidação única, diferença devolvida e virada de ciclo (sem CMSaaS). */
describe("IA: liquidação da reserva", () => {
  let org: SyntheticOrg;
  let antes: { ia_kb_billing: unknown } | undefined;
  const db = getMigratorDb();

  const ciclo = (inicio: number) => ({
    cycle_start: new Date(Date.now() - inicio).toISOString(),
    next_due_date: new Date(Date.now() + 20 * 86_400_000).toISOString(),
  });
  async function gravarCiclo(valor: unknown) {
    const json = valor ? JSON.stringify(valor) : null;
    await db
      .insertInto("platform_installation_status")
      .values({ id: "singleton", ia_kb_billing: json })
      .onConflict((oc) => oc.column("id").doUpdateSet({ ia_kb_billing: json }))
      .execute();
  }
  const uso = async () =>
    Number(
      (
        await db
          .selectFrom("organizations")
          .select("ai_current_month_usage_usd as u")
          .where("id", "=", org.id)
          .executeTakeFirstOrThrow()
      ).u,
    );
  const reservar = async (valor: number) => {
    const r = await reservadorDeSaldoDeIa(
      getAppDb(),
      org.id,
    )({
      taskType: "analise-ia",
      chave: randomUUID(),
      tetoUsd: valor,
      quoteId: "aiq_teste",
      ptax: 5,
    });
    return "recusa" in r ? null : (r as SaldoReservado);
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("ia-ciclo");
    await db
      .updateTable("organizations")
      .set({ ai_monthly_budget_usd: "1" })
      .where("id", "=", org.id)
      .execute();
    antes = await db
      .selectFrom("platform_installation_status")
      .select("ia_kb_billing")
      .where("id", "=", "singleton")
      .executeTakeFirst();
  });
  afterAll(async () => {
    await gravarCiclo(antes?.ia_kb_billing ?? null);
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("devolve a diferença, liquida uma vez e mantém o ciclo de origem", async () => {
    await gravarCiclo(ciclo(5 * 86_400_000));
    const seis = await Promise.all(Array.from({ length: 6 }, () => reservar(0.25)));
    expect(seis.filter(Boolean)).toHaveLength(4);
    const [a, b, c, d] = seis.filter((r): r is SaldoReservado => r !== null);
    await a!.liquidar(0.05);
    await a!.liquidar(0.05); // confirmação repetida
    expect(await uso()).toBeCloseTo(0.05, 6);
    await b!.cancelar();
    await c!.cancelar();
    await d!.cancelar();
    expect(await reservar(0.95)).not.toBeNull();
    expect(await reservar(0.01)).toBeNull();

    const tardia = await db
      .selectFrom("ai_budget_reservations")
      .select("period_key")
      .where("organization_id", "=", org.id)
      .where("status", "=", "aberta")
      .executeTakeFirstOrThrow();
    await gravarCiclo(ciclo(60_000)); // o ciclo vira com a resposta ainda por chegar
    expect(await reservar(1)).not.toBeNull();
    const aberta = await db
      .selectFrom("ai_budget_reservations")
      .select(["id", "period_key"])
      .where("organization_id", "=", org.id)
      .where("status", "=", "aberta")
      .where("reserved_usd", "=", "0.950000")
      .executeTakeFirstOrThrow();
    expect(aberta.period_key).toBe(tardia.period_key);
    const { liquidarReservaDeIa } = await import("db");
    await liquidarReservaDeIa(getAppDb(), org.id, aberta.id, 0.9);
    expect(await uso()).toBe(0); // não pesa no ciclo novo
  });
});
