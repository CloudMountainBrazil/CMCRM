import { BadRequestException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * Único ponto que decide o que vai para `opportunities.outcome_reason` numa perda (D-GANHO-PERDA,
 * dono, 08/11/2026). Com motivos cadastrados (`taxonomy_terms`, kind 'loss_reason'), só eles: grava
 * o nome como foi cadastrado. O motivo "Outro", se o admin o cadastrar, leva explicação escrita e
 * é gravado como "Outro: explicação". Sem cadastro nenhum, texto livre de 3 caracteres ou mais.
 */
export async function validarMotivoDaPerda(
  trx: Transaction<Database>,
  informado: string,
): Promise<string> {
  const motivo = informado.trim();
  const ativos = await trx
    .selectFrom("taxonomy_terms")
    .select(["label"])
    .where("kind", "=", "loss_reason")
    .where("is_active", "=", true)
    .orderBy("sort_order")
    .orderBy("label")
    .execute();
  if (ativos.length === 0) {
    if (motivo.length < 3) {
      throw new BadRequestException("motivo da perda deve ter ao menos 3 caracteres");
    }
    return motivo;
  }
  const [cabeca = "", ...resto] = motivo.split(":");
  const outro = cabeca.trim().toLowerCase() === "outro";
  const procurado = outro ? "outro" : motivo.toLowerCase();
  const termo = ativos.find((t) => t.label.trim().toLowerCase() === procurado);
  if (!termo) {
    throw new BadRequestException(
      `motivo da perda deve ser um dos cadastrados: ${ativos.map((t) => t.label).join(", ")}`,
    );
  }
  if (!outro) return termo.label;
  const explicacao = resto.join(":").trim();
  if (explicacao.length < 3) {
    throw new BadRequestException('explique o motivo "Outro" com ao menos 3 caracteres');
  }
  return `${termo.label}: ${explicacao}`;
}
