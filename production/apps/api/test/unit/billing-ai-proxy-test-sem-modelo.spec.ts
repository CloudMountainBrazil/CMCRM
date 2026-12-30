import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { BillingService } from "../../src/modules/billing/billing.service.js";
import { RunAiProxyTestDto } from "../../src/modules/billing/dto/run-ai-proxy-test.dto.js";

/**
 * CM2 (30/11/2026, decisão do dono: "quem deve definir o modelo é o CMSaaS, produto não define
 * modelo"): o teste de IA do Billing manda só `taskType` + `prompt`. Antes fixava
 * openai/gpt-4o-mini e o DTO só aceitava esse par.
 */
describe("billing ai-proxy-test sem escolha de modelo", () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const meta = { type: "body" as const, metatype: RunAiProxyTestDto };

  it("o DTO recusa provider e model (400), como a API roda com forbidNonWhitelisted", async () => {
    await expect(pipe.transform({ prompt: "oi", provider: "openai" }, meta)).rejects.toThrow();
    await expect(pipe.transform({ prompt: "oi", model: "gpt-4o-mini" }, meta)).rejects.toThrow();
    await expect(pipe.transform({ prompt: "oi" }, meta)).resolves.toBeInstanceOf(RunAiProxyTestDto);
  });

  it("o service entrega ao Temporal organização, taskType e prompt, nenhum provider/model", async () => {
    const runAiProxyTest = vi.fn(async () => ({
      ok: true,
      httpStatus: 200,
      text: "ok",
      billedCostUsd: 0,
    }));
    const service = new BillingService(
      {} as never,
      { runAiProxyTest } as never,
      {} as never,
      {} as never,
    );

    await service.runAiProxyTest("org-1", { prompt: "oi" } as RunAiProxyTestDto);

    const input = (runAiProxyTest.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(Object.keys(input).sort()).toEqual(["organizationId", "prompt", "taskType"]);
    expect(input.taskType).toBe("analise-ia");
  });
});
