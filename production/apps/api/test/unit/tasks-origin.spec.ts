import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";
import { CreateTaskDto } from "../../src/modules/tasks/dto/create-task.dto.js";

/**
 * Ressalva da revisão de segurança sobre U-CRMB-22 onda 2 (U-CRMB-22-RESSALVAS-MOTOR, dono
 * 09/11/2026): 'automacao' só pode ser gravado por quem executa a ação `criar_tarefa` do
 * motor de automação (`infra/temporal/src/automations/actions.ts`, grava direto via Kysely,
 * nunca por este DTO) — mesmo raciocínio de `opportunity-origin.spec.ts`. Antes do conserto,
 * `TASK_ORIGINS` (lista completa) era usado DIRETO no `@IsIn` do DTO, então qualquer usuário
 * autenticado podia criar uma tarefa com `origin: "automacao"` por HTTP e forjar a origem de
 * auditoria.
 *
 * U-NOVO-TASK-ORIGIN-SISTEMA (QA F3, decidido pelo agent-master, 09/11/2026): 'sistema' entrou
 * na mesma exclusão — só `runSlaSweep` grava esse valor, direto via Kysely, nunca por este
 * DTO; medido que nenhuma tela/cliente de API usa `origin: "sistema"` por HTTP.
 */
describe("CreateTaskDto.origin — HTTP recusa 'automacao' e 'sistema' (U-CRMB-22-RESSALVAS-MOTOR, U-NOVO-TASK-ORIGIN-SISTEMA)", () => {
  it.each([
    ["manual", true],
    ["ia", true],
    ["reuniao", true],
    ["sistema", false],
    ["automacao", false],
    ["outro-qualquer", false],
  ])("origin=%j é aceito=%s", async (origin, esperado) => {
    const dto = plainToInstance(CreateTaskDto, {
      title: "Tarefa teste",
      origin,
    });
    const errors = await validate(dto);
    const temErroDeOrigem = errors.some((e) => e.property === "origin");
    expect(!temErroDeOrigem).toBe(esperado);
  });

  it("continua opcional — omitir origin não gera erro", async () => {
    const dto = plainToInstance(CreateTaskDto, { title: "Tarefa teste" });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === "origin")).toBe(false);
  });
});
