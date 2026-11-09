import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Executores das 3 ações
 * INTERNAS desta onda — gravam direto via Kysely NA MESMA trx tenant-scoped do run
 * (`sweep.ts`), nunca chamando `TasksService`/`NotificationsService`/
 * `CustomFieldValuesService` (apps/api, com NestJS DI): o worker do Temporal é um processo
 * separado, sem DI — mesmo raciocínio já documentado em `notifyUser`/`runSlaSweep`
 * (activities.ts). `enviar_email`/`chamar_webhook` são a onda 3, não têm executor aqui.
 *
 * A atomicidade "ação + automation_runs concluído" é de quem chama (`sweep.ts`): se este
 * executor lançar, a trx inteira desfaz (run continua 'pendente', nunca marcado
 * 'concluido' com a ação pela metade) — é isso, e não uma segunda escrita de controle aqui,
 * que garante "criar tarefa cria UMA tarefa mesmo reexecutada".
 */

export interface CriarTarefaPayload {
  title: string;
  description: string | null;
  priority: "alta" | "media" | "baixa";
  assigneeUserId: string | null;
}

export interface NotificarPayload {
  target: "fixed" | "org_admins";
  userId: string | null;
  kind: string;
  title: string;
  body: string | null;
  route: string;
}

export interface PreencherCampoPayload {
  fieldDefinitionId: string;
  valueText: string | null;
  valueNumber: string | null;
  valueDate: string | null;
  valueBoolean: boolean | null;
  valueOptionId: string | null;
}

export interface ActionExecutionResult {
  [key: string]: unknown;
}

/** `origin: 'automacao'` — novo valor de `TASK_ORIGINS` (mesmo padrão de `'sistema'` para `runSlaSweep`, migration/DTO desta onda). */
export async function executeCriarTarefa(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: string,
  entityId: string,
  payload: CriarTarefaPayload,
): Promise<ActionExecutionResult> {
  const linkColumn =
    entityType === "company"
      ? { company_id: entityId }
      : entityType === "opportunity"
        ? { opportunity_id: entityId }
        : entityType === "person"
          ? { person_id: entityId }
          : {};

  const task = await trx
    .insertInto("tasks")
    .values({
      organization_id: organizationId,
      title: payload.title,
      description: payload.description,
      assignee_user_id: payload.assigneeUserId,
      priority: payload.priority,
      origin: "automacao",
      ...linkColumn,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return { taskId: task.id };
}

async function notifyUserDirect(
  trx: Transaction<Database>,
  organizationId: string,
  userId: string,
  input: { kind: string; title: string; body: string | null; route: string },
): Promise<void> {
  await trx
    .insertInto("notifications")
    .values({
      organization_id: organizationId,
      user_id: userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      route: input.route,
      source_table: "automation_runs",
      source_id: null,
    })
    .execute();
}

export async function executeNotificar(
  trx: Transaction<Database>,
  organizationId: string,
  payload: NotificarPayload,
): Promise<ActionExecutionResult> {
  if (payload.target === "fixed") {
    if (!payload.userId) throw new Error("notificar: payload.userId ausente para target 'fixed'");
    await notifyUserDirect(trx, organizationId, payload.userId, payload);
    return { notified: [payload.userId] };
  }
  const admins = await trx.selectFrom("users").select("id").where("role", "=", "org_admin").execute();
  for (const admin of admins) {
    await notifyUserDirect(trx, organizationId, admin.id, payload);
  }
  return { notified: admins.map((admin) => admin.id) };
}

export async function executePreencherCampo(
  trx: Transaction<Database>,
  organizationId: string,
  entityType: string,
  entityId: string,
  payload: PreencherCampoPayload,
): Promise<ActionExecutionResult> {
  await trx
    .insertInto("custom_field_values")
    .values({
      organization_id: organizationId,
      field_definition_id: payload.fieldDefinitionId,
      entity_type: entityType,
      entity_id: entityId,
      value_text: payload.valueText,
      value_number: payload.valueNumber,
      value_date: payload.valueDate,
      value_boolean: payload.valueBoolean,
      value_option_id: payload.valueOptionId,
    })
    .onConflict((oc) =>
      oc.columns(["organization_id", "field_definition_id", "entity_id"]).doUpdateSet({
        value_text: payload.valueText,
        value_number: payload.valueNumber,
        value_date: payload.valueDate,
        value_boolean: payload.valueBoolean,
        value_option_id: payload.valueOptionId,
        updated_at: new Date().toISOString(),
      }),
    )
    .execute();
  return { fieldDefinitionId: payload.fieldDefinitionId };
}
