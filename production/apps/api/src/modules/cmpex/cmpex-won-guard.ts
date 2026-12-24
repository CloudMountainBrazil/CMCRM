import { BadRequestException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";
import { CMPEX_INTEGRATION_KEY, lerConfig } from "./cmpex-config.js";

/**
 * C13 (CMPEX F7) — a guarda de ganho "exige proposta aceita", chamada por `moveStage` dentro do ramo
 * de etapa `ganha`. Com a opção desligada (padrão) ou sem integração `cmpex` habilitada, não faz
 * nada: o comportamento de quem não usa CMPEX fica idêntico ao de antes.
 *
 * Todo caminho que ganha passa por `moveStage` (tela, copiloto, executor de ações de IA), então
 * todos herdam a recusa. A proposta que vale é a `aceita` não descartada nem arquivada.
 */
export async function assertGanhoComPropostaAceita(
  trx: Transaction<Database>,
  organizationId: string,
  opportunityId: string,
): Promise<void> {
  const linha = await trx
    .selectFrom("integration_settings")
    .select(["enabled", "config"])
    .where("organization_id", "=", organizationId)
    .where("integration_key", "=", CMPEX_INTEGRATION_KEY)
    .executeTakeFirst();
  if (!linha?.enabled) return;
  if (!lerConfig(linha.config).wonRequiresAcceptedProposal) return;

  const aceita = await trx
    .selectFrom("proposals")
    .select("id")
    .where("opportunity_id", "=", opportunityId)
    .where("status", "=", "aceita")
    .where("presales_discarded_at", "is", null)
    .where("archived_at", "is", null)
    .limit(1)
    .executeTakeFirst();
  if (!aceita) {
    throw new BadRequestException(
      "esta organização exige uma proposta aceita para marcar a oportunidade como ganha",
    );
  }
}
