import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";
import { exceptionFactoryEmPortugues } from "../../src/common/validation-exception-factory.js";
import { CreateCalendarEventDto } from "../../src/modules/calendar-events/dto/create-calendar-event.dto.js";
import { CreateOpportunityDto } from "../../src/modules/opportunities/dto/create-opportunity.dto.js";

/**
 * CMCRM-024 (QA E2E 08/11/2026): o `ValidationPipe` global sem `exceptionFactory` devolvia a
 * mensagem padrão do `class-validator` -- sempre em inglês, sempre com o nome técnico do
 * campo ("value must not be less than 0"). Regressão: a fábrica usada pelo `ValidationPipe`
 * (`main.ts`) traduz para pt-BR com o rótulo de negócio do campo.
 */
describe("exceptionFactoryEmPortugues (CMCRM-024)", () => {
  it("traduz a violação de @Min/@Max para pt-BR com rótulo de negócio, nunca o texto padrão em inglês", async () => {
    const dto = plainToInstance(CreateOpportunityDto, {
      name: "Oportunidade de teste",
      companyId: "11111111-1111-4111-8111-111111111111",
      value: -10,
    });
    const erros = await validate(dto);
    expect(erros.length).toBeGreaterThan(0);

    const excecao = exceptionFactoryEmPortugues(erros);
    const body = excecao.getResponse() as { message: string[] };

    expect(
      body.message.some((m) => m.includes("o valor") && m.includes("não pode ser menor que 0")),
    ).toBe(true);
    expect(body.message.join(" ")).not.toMatch(/must not be|should not be|must be a/i);
  });

  it("traduz um campo SEM rótulo cadastrado pro nome em palavras, nunca o identificador camelCase cru", async () => {
    const dto = plainToInstance(CreateCalendarEventDto, {
      title: "Reunião de teste",
      startsAt: "2026-11-08T10:00:00.000Z",
      endsAt: "2026-11-08T11:00:00.000Z",
      allDay: "nao-e-booleano",
    });
    const erros = await validate(dto);
    const excecao = exceptionFactoryEmPortugues(erros);
    const body = excecao.getResponse() as { message: string[] };

    // "allDay" não está em ROTULOS_DE_CAMPO -- cai no fallback (camelCase -> palavras),
    // nunca o identificador técnico cru.
    expect(body.message.join(" ")).not.toMatch(/allDay/);
    expect(body.message.some((m) => m.includes("all day"))).toBe(true);
  });
});
