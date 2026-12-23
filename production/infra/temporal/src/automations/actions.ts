import type { Transaction } from "kysely";
import {
  lerPecasDaTarefa,
  montarTextoDaTarefa,
  resolveTaskAssignee,
  temPeca,
  type Database,
  type EntidadeDaTarefa,
} from "db";
import nodemailer from "nodemailer";
import { decryptSecret, resolvePublicHost, sendMail, UnsafeHostError } from "integrations-security";
import { sendWebhook } from "./webhook-client.js";

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Executores das 3 ações
 * INTERNAS desta onda — gravam direto via Kysely NA MESMA trx tenant-scoped do run
 * (`sweep.ts`), nunca chamando `TasksService`/`NotificationsService`/
 * `CustomFieldValuesService` (apps/api, com NestJS DI): o worker do Temporal é um processo
 * separado, sem DI — mesmo raciocínio já documentado em `notifyUser`/`runSlaSweep`
 * (activities.ts).
 *
 * A atomicidade "ação + automation_runs concluído" é de quem chama (`sweep.ts`): se este
 * executor lançar, a trx inteira desfaz (run continua 'pendente', nunca marcado
 * 'concluido' com a ação pela metade) — é isso, e não uma segunda escrita de controle aqui,
 * que garante "criar tarefa cria UMA tarefa mesmo reexecutada".
 *
 * Onda 3 acrescenta as 2 ações EXTERNAS (`enviar_email`/`chamar_webhook`). Diferente das 3
 * internas, elas não escrevem em nenhuma tabela de negócio do CMCRM — `executeEnviarEmail`
 * duplica deliberadamente o ramo de envio SMTP de `CommunicationsService.sendMessage`
 * (mesmo motivo/mesmo padrão já usado por `sendDigestEmail`, `infra/temporal/src/
 * integrations/digest-email.ts`: dois processos independentemente deployáveis, sem pacote de
 * workspace compartilhado para lógica de negócio) — é notificação de sistema, não uma
 * resposta dentro de uma thread de `communications`, então nunca grava
 * `communication_messages`. `executeChamarWebhook` delega ao cliente HTTP dedicado
 * (`webhook-client.ts`, host-guard + HMAC + redirect manual + timeout/retries).
 */

export interface CriarTarefaPayload {
  title: string;
  description: string | null;
  priority: "alta" | "media" | "baixa";
  /**
   * CRM-AU (dono, 07/12/2026): LEGADO, ignorado. A tarefa vai SEMPRE ao dono do registro que
   * disparou a automação (`resolveTaskAssignee`); regra antiga que ainda carrega o campo continua
   * valendo, sem migration destrutiva.
   */
  assigneeUserId?: string | null;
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

export interface EnviarEmailPayload {
  to: string;
  subject: string;
  body: string;
}

export interface ChamarWebhookPayload {
  url: string;
  secretEncrypted: string;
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

  const assigneeUserId = await resolveTaskAssignee(trx, organizationId, entityType, entityId);
  // Peças do registro: lidas agora, só o que quem recebe a tarefa pode ver.
  const modelos = `${payload.title}${payload.description ?? ""}`;
  const pecas = temPeca(modelos)
    ? await lerPecasDaTarefa(trx, entityType as EntidadeDaTarefa, entityId, assigneeUserId)
    : {};
  const task = await trx
    .insertInto("tasks")
    .values({
      organization_id: organizationId,
      title: montarTextoDaTarefa(payload.title, pecas),
      description:
        payload.description === null ? null : montarTextoDaTarefa(payload.description, pecas),
      assignee_user_id: assigneeUserId,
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
  const admins = await trx
    .selectFrom("users")
    .select("id")
    .where("role", "=", "org_admin")
    .execute();
  for (const admin of admins) {
    await notifyUserDirect(trx, organizationId, admin.id, payload);
  }
  return { notified: admins.map((admin) => admin.id) };
}

/**
 * U-CRMB-22-RESSALVAS-GANCHOS item (1) (dono 09/11/2026, QA F3 sessão final) — conexão do
 * bloqueio de laço preparado em `automation-enqueue.ts`
 * (`enqueueAutomationRuns`/`origin = 'automacao'`, 88f83b54): esta função NUNCA chama
 * `enqueueFieldChangeRuns`/`enqueueAutomationRuns` depois de escrever
 * `custom_field_values` — e não PODE chamar (`infra/temporal` não depende de `apps/api`,
 * ver `package.json`: só `db`/`ai-gateway`/`integrations-security`, nenhuma dependência de
 * workspace para o Nest da API). É a alternativa explicitamente aceita pela revisão de
 * segurança ("escrita feita pelo executor da automação não enfileira regra") em vez de um
 * limite de profundidade: uma regra "campo X muda → preencher X" nunca reentra na avaliação
 * de regras por este caminho, e uma cadeia A→B→A morre no primeiro salto porque o segundo
 * salto (a escrita de B) também não enfileira nada. Prova:
 * `infra/temporal/test/automation-sweep.spec.ts` ("bloqueio de laço…").
 *
 * `preencher_campo` só grava campo PERSONALIZADO (`fieldDefinitionId`) — não existe caminho
 * de `action_type = 'preencher_campo'` escrevendo campo NATIVO via `update()` de entidade
 * (`AutomationRulesService.validateActionPayload`, caso `'preencher_campo'`, só aceita
 * `fieldDefinitionId`); a ressalva que pediu "inclusive quando grava campo nativo" cobria um
 * caminho que não existe nesta v1, não um gancho que faltava ligar.
 */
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

/**
 * Onda 3 — usa a conexão SMTP COMPARTILHADA da organização (`user_id is null`), nunca uma
 * pessoal: a automação não age em nome de um usuário específico, mesmo raciocínio de
 * `resolveSendableConnection` (`CustomEmailIntegrationService`) quando não há conexão
 * pessoal — aqui não existe "pessoal" possível, então é direto a compartilhada ou erro claro.
 */
export async function executeEnviarEmail(
  trx: Transaction<Database>,
  payload: EnviarEmailPayload,
): Promise<ActionExecutionResult> {
  const connection = await trx
    .selectFrom("integration_custom_email_connections")
    .select(["smtp_host", "smtp_port", "smtp_use_tls", "username", "password_encrypted"])
    .where("user_id", "is", null)
    .executeTakeFirst();
  if (!connection) {
    throw new Error(
      "nenhuma conexão de e-mail configurada na organização (Administração > Integrações)",
    );
  }

  let resolvedIp: string;
  try {
    resolvedIp = await resolvePublicHost(connection.smtp_host);
  } catch (err) {
    throw new Error(
      err instanceof UnsafeHostError ? err.message : "host de envio de e-mail não permitido.",
    );
  }

  const transport = nodemailer.createTransport({
    host: resolvedIp,
    port: connection.smtp_port,
    secure: connection.smtp_use_tls,
    tls: connection.smtp_use_tls ? { servername: connection.smtp_host } : undefined,
    auth: { user: connection.username, pass: decryptSecret(connection.password_encrypted) },
  });
  try {
    const info = await sendMail(transport, {
      from: connection.username,
      to: payload.to,
      subject: payload.subject,
      text: payload.body,
    });
    return { to: payload.to, messageId: info.messageId ?? null };
  } finally {
    transport.close();
  }
}

export async function executeChamarWebhook(
  organizationId: string,
  entityType: string,
  entityId: string,
  ruleId: string,
  payload: ChamarWebhookPayload,
): Promise<ActionExecutionResult> {
  const secret = decryptSecret(payload.secretEncrypted);
  const result = await sendWebhook(payload.url, secret, {
    organizationId,
    entityType,
    entityId,
    ruleId,
    occurredAt: new Date().toISOString(),
  });
  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error(`webhook respondeu HTTP ${result.statusCode}: ${result.bodySnippet}`);
  }
  return { statusCode: result.statusCode, durationMs: result.durationMs };
}
