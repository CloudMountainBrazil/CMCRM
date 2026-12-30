import { BadRequestException } from "@nestjs/common";
import { diaNoFuso, fusoDaOrganizacao, type Database } from "db";
import { sql, type Transaction } from "kysely";

/** Data efetiva da venda (R4-8.3): validação, registro só de acréscimo e aviso ao gestor. */
export interface NovaDataDaVenda {
  organizationId: string;
  opportunityId: string;
  historyId: string;
  data: string;
  /** Data que valia antes, numa correção; `null` no lançamento do ganho. */
  anterior: string | null;
  justificativa?: string;
  autorId: string | null;
}

const br = (dia: string) => dia.split("-").reverse().join("/");

export async function registrarDataDaVenda(
  trx: Transaction<Database>,
  venda: NovaDataDaVenda,
): Promise<void> {
  const fuso = await fusoDaOrganizacao(trx, venda.organizationId);
  const hoje = diaNoFuso(new Date(), fuso);
  const lido = new Date(`${venda.data}T00:00:00Z`);
  if (Number.isNaN(lido.getTime()) || lido.toISOString().slice(0, 10) !== venda.data) {
    throw new BadRequestException("a data da venda não existe no calendário");
  }
  if (venda.data > hoje) {
    throw new BadRequestException("a data da venda não pode ser no futuro");
  }
  const reabertura = await trx
    .selectFrom("opportunity_stage_history")
    .select(sql<Date | null>`max(changed_at)`.as("em"))
    .where("opportunity_id", "=", venda.opportunityId)
    .where("reopened_from_status", "=", "ganha")
    .executeTakeFirst();
  if (reabertura?.em && venda.data < diaNoFuso(new Date(reabertura.em), fuso)) {
    throw new BadRequestException(
      `a data da venda não pode ser antes da reabertura (${br(diaNoFuso(new Date(reabertura.em), fuso))})`,
    );
  }
  // "Período anterior": o mês é o menor período de meta; mês passado muda o que já foi divulgado.
  const mesAtual = hoje.slice(0, 7);
  const retroativa =
    venda.data.slice(0, 7) < mesAtual ||
    (venda.anterior !== null && venda.anterior.slice(0, 7) < mesAtual);
  const justificativa = venda.justificativa?.trim() || null;
  if (retroativa && (justificativa === null || justificativa.length < 5)) {
    throw new BadRequestException(
      "a data é de um mês anterior: escreva a justificativa (pelo menos 5 letras)",
    );
  }

  await trx
    .insertInto("opportunity_win_dates")
    .values({
      organization_id: venda.organizationId,
      opportunity_id: venda.opportunityId,
      history_id: venda.historyId,
      effective_date: venda.data,
      previous_date: venda.anterior,
      justification: justificativa,
      recorded_by_user_id: venda.autorId,
    })
    .execute();

  if (retroativa) await avisarGestor(trx, venda);
}

/** Gestor da equipe do responsável; sem gestor (ou sendo ele o autor), os administradores. */
async function avisarGestor(trx: Transaction<Database>, venda: NovaDataDaVenda): Promise<void> {
  const negocio = await trx
    .selectFrom("opportunities")
    .leftJoin("users as dono", "dono.id", "opportunities.owner_user_id")
    .leftJoin("teams", "teams.id", "dono.team_id")
    .select(["opportunities.name", "dono.name as dono", "teams.manager_user_id as gestor"])
    .where("opportunities.id", "=", venda.opportunityId)
    .executeTakeFirstOrThrow();
  let destinatarios =
    negocio.gestor && negocio.gestor !== venda.autorId ? [negocio.gestor] : ([] as string[]);
  if (destinatarios.length === 0) {
    const admins = await trx
      .selectFrom("users")
      .select("id")
      .where("role", "=", "org_admin")
      .execute();
    destinatarios = admins.map((a) => a.id).filter((id) => id !== venda.autorId);
  }
  if (destinatarios.length === 0) return;
  const mudanca = venda.anterior
    ? `A data da venda passou de ${br(venda.anterior)} para ${br(venda.data)}.`
    : `Venda lançada agora com data de ${br(venda.data)}.`;
  await trx
    .insertInto("notifications")
    .values(
      destinatarios.map((userId) => ({
        organization_id: venda.organizationId,
        user_id: userId,
        kind: "venda_data_retroativa",
        title: `Data de venda em mês anterior: ${negocio.name}`,
        body: `${mudanca} Responsável: ${negocio.dono ?? "sem responsável"}. Metas e relatórios do período foram recalculados.`,
        route: `/app/opportunities/${venda.opportunityId}`,
        source_table: "opportunities",
        source_id: venda.opportunityId,
      })),
    )
    .execute();
}
