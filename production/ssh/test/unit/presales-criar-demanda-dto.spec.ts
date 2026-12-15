import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { CriarDemandaDto } from "../../src/modules/presales/dto/criar-demanda.dto.js";
import { faltamNaFicha } from "../../src/modules/presales/presales-sheet.js";
import { exceptionFactoryEmPortugues } from "../../src/common/validation-exception-factory.js";

/**
 * ACH-E-02 (L6): ficha só com título tem de passar pelo `ValidationPipe` (mesma configuração do
 * `main.ts`) e cair na regra de negócio (`faltamNaFicha` → 422 em `criarDemanda`), em vez de
 * morrer em 400 antes de o serviço rodar.
 */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  exceptionFactory: exceptionFactoryEmPortugues,
});

describe("POST /presales/opportunities/:id/demands — validação da ficha (ACH-E-02)", () => {
  it("ficha só com título passa pelo DTO; o que falta sai de faltamNaFicha (vira 422 no serviço)", async () => {
    const corpo = (await pipe.transform(
      { sheet: { title: "Registro de preços" } },
      { type: "body", metatype: CriarDemandaDto },
    )) as CriarDemandaDto;
    expect(faltamNaFicha(corpo.sheet)).toEqual([
      "vertical",
      "descrição",
      "prazo de entrega",
      "validade da proposta",
      "orientação de marca",
    ]);
  });

  it("tipo errado continua 400 (campo texto recebendo número)", async () => {
    await expect(
      pipe.transform({ sheet: { title: 123 } }, { type: "body", metatype: CriarDemandaDto }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("valor de orientação fora da lista não é 400: vira item da lista do 422", async () => {
    const corpo = (await pipe.transform(
      { sheet: { title: "x", ai_orientation_mode: "inventado" } },
      { type: "body", metatype: CriarDemandaDto },
    )) as CriarDemandaDto;
    expect(faltamNaFicha(corpo.sheet)).toContain(
      "orientação de marca (valor fora da lista aceita pelo PreSales)",
    );
  });
});
