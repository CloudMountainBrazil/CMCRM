import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { TenantContext } from "db";
import { AiAutomaticActionService } from "../../src/modules/ai-autonomy/automatic-action.service.js";
import type { AiAutonomyService } from "../../src/modules/ai-autonomy/ai-autonomy.service.js";
import type { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import type { AiActionExecutorService } from "../../src/modules/ai-action-execution/ai-action-executor.service.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * Item A do contrato QA f1-cmcrm1-c (08/11/2026): a lacuna registrada no fechamento de
 * INT-022/INT-023 (`docs/08-PENDENCIAS.md`, "POST /ai/agents/:agentKey/run pode escapar do
 * bloqueio de read_only quando o actionType já foi promovido para automático"). Este teste
 * prova que `resolveExecutionMode` — o ÚNICO ponto que o worker e a tela consultam — nunca
 * devolve "automatico" quando a licença está em `read_only`/`full_lockout`, MESMO com o
 * actionType já promovido (`listAutomaticActionTypes` simulado para incluir o actionType):
 * sem isso o teste provaria só o caminho feliz, não a regressão real.
 *
 * `AiAutonomyService`/`AiRunsService`/`AiActionExecutorService` são stubs: o curto-circuito de
 * `block_mode` acontece ANTES de qualquer um dos três ser consultado, e um teste que dependesse
 * deles de verdade estaria testando infraestrutura alheia a esta unidade.
 */
function stubAutonomyPromovendo(actionType: string): AiAutonomyService {
  return {
    listAutomaticActionTypes: async () => new Set([actionType]),
  } as unknown as AiAutonomyService;
}

async function limparSingleton(): Promise<void> {
  await getMigratorDb()
    .deleteFrom("platform_installation_status")
    .where("id", "=", "singleton")
    .execute();
}

async function seedBlockMode(blockMode: "read_only" | "full_lockout" | null): Promise<void> {
  await limparSingleton();
  await getMigratorDb()
    .insertInto("platform_installation_status")
    .values({
      id: "singleton",
      installation_id: "inst-qa-f1-item-a",
      block_mode: blockMode,
      license_verified: true,
      license_valid_until: new Date(Date.now() + 86_400_000).toISOString(),
      modules: JSON.stringify([]),
    })
    .execute();
}

const tenantContext: TenantContext = { organizationId: "org-qa-f1-item-a" };

describe("AiAutomaticActionService.resolveExecutionMode respeita block_mode da licença (Item A, 08/11/2026)", () => {
  afterEach(async () => {
    await limparSingleton();
  });

  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("read_only: actionType JÁ PROMOVIDO para automático cai para 'aprovacao' — nenhum efeito de escrita automática", async () => {
    await seedBlockMode("read_only");
    const service = new AiAutomaticActionService(
      getAppDb(),
      stubAutonomyPromovendo("create_task"),
      {} as unknown as AiRunsService,
      {} as unknown as AiActionExecutorService,
    );

    await expect(service.resolveExecutionMode(tenantContext, "create_task")).resolves.toBe(
      "aprovacao",
    );
  });

  it("full_lockout: mesmo com promoção, também cai para 'aprovacao'", async () => {
    await seedBlockMode("full_lockout");
    const service = new AiAutomaticActionService(
      getAppDb(),
      stubAutonomyPromovendo("create_task"),
      {} as unknown as AiRunsService,
      {} as unknown as AiActionExecutorService,
    );

    await expect(service.resolveExecutionMode(tenantContext, "create_task")).resolves.toBe(
      "aprovacao",
    );
  });

  it("sem bloqueio: o mesmo actionType promovido resolve para 'automatico' — prova que o stub de promoção é real, não um aprovacao por acidente", async () => {
    await seedBlockMode(null);
    const service = new AiAutomaticActionService(
      getAppDb(),
      stubAutonomyPromovendo("create_task"),
      {} as unknown as AiRunsService,
      {} as unknown as AiActionExecutorService,
    );

    await expect(service.resolveExecutionMode(tenantContext, "create_task")).resolves.toBe(
      "automatico",
    );
  });
});
