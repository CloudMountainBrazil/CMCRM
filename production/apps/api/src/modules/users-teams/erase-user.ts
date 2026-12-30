import { randomUUID } from "node:crypto";
import type { Transaction } from "kysely";
import { countNamesakes, separarContatos, type Database } from "db";
import { limparTextos } from "../privacy/erasure-texto.js";
import { invalidarAcessoDeContingencia } from "../cmiam-contingency/contingency-access.js";

/** A contagem que decide a troca do nome, a mesma para a prévia da remoção e para a remoção. */
export async function contarHomonimosDoUsuario(
  trx: Transaction<Database>,
  organizationId: string,
  userId: string,
): Promise<number> {
  const u = await trx
    .selectFrom("users")
    .select(["name", "email", "phone"])
    .where("id", "=", userId)
    .executeTakeFirst();
  if (!u) return 0;
  return countNamesakes(trx, organizationId, {
    id: userId,
    name: u.name,
    contacts: [u.email, u.phone].filter((c): c is string => Boolean(c)),
  });
}

/**
 * F4 do CMIaM, C5 — o núcleo ÚNICO da eliminação local de dados pessoais de uma conta (doc 03, R19).
 * Quem o chama: `UsersTeamsService.removeUser` (eliminação local, pela tela) e R19 (pelo CMIaM). A
 * linha de `users` SOBREVIVE (é FK de ~20 colunas de histórico), então o `ON DELETE CASCADE` não
 * dispara: tudo o que é `iam_*` da conta sai AQUI, na mesma transação, por DELETE explícito.
 *
 * O que sai: o vínculo (`iam_account_link`), o verificador de contingência
 * (`iam_contingency_credential`), os códigos CRM-... (`iam_contingency_code`), as liberações
 * temporárias da conta (`iam_temporary_access`) e a credencial local (regra 9 do plano F4).
 *
 * Quem chama já tomou `lockOrganizationAdmins`, recusou conta mestre e último administrador, e
 * decide a trilha de auditoria: ela é purgada DEPOIS do commit (`UserAuditPurger`), porque as linhas
 * de `audit_log` só existem quando o gatilho commitou.
 */
export interface EraseUserInput {
  organizationId: string;
  userId: string;
  actorUserId: string | null;
  /** Gestor substituto das equipes que a conta gerenciava; `null` deixa as equipes sem gestor. */
  replacementManagerId: string | null;
  /** Reaplicação pós-restore: troca os textos na transação, sem segundo plano. */
  textosNaHora?: boolean;
  /** Ações que a ocultação da trilha deixa intactas (a auditoria do R19). */
  manterNaTrilha?: string[];
}

export async function eraseUserAccount(
  trx: Transaction<Database>,
  input: EraseUserInput,
): Promise<{
  id: string;
  name: string;
  email: string;
  status: string;
  removedAt: Date | null;
  /** O vínculo que saiu (SEC-2, achado 5: a trilha dele também é purgada); `null` se já não havia. */
  accountLinkId: string | null;
  externalId: string | null;
  /** Troca de texto que ficou para o segundo plano: iniciar DEPOIS do commit. */
  textoJobId: string | null;
}> {
  const { organizationId, userId } = input;
  const now = new Date().toISOString();

  // Equipes que a pessoa gerenciava ficam sem gestor (ou com o substituto) — deixar o id de um
  // usuário removido como gestor manteria um nome anonimizado no topo da equipe.
  await trx
    .updateTable("teams")
    .set({ manager_user_id: input.replacementManagerId, updated_at: now })
    .where("manager_user_id", "=", userId)
    .execute();

  // O vínculo é lido ANTES de sair: a purga da trilha precisa do `account_link_id` e do `external_id`.
  const vinculo = await trx
    .selectFrom("iam_account_link")
    .select(["account_link_id", "external_id"])
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", userId)
    .executeTakeFirst();

  // AUD12, item 1: identificadores do titular lidos ANTES de saírem da linha; o texto livre da
  // organização que os cita é varrido na mesma transação (só os dele; ver `erasure-text-scrub.ts`).
  const titular = await trx
    .selectFrom("users")
    .select(["name", "email", "phone"])
    .where("id", "=", userId)
    .executeTakeFirst();
  let textoJobId: string | null = null;
  if (titular) {
    // Mesma trava de pessoa e lead: com homônimo, o nome não decide quem é; só e-mail e telefone saem.
    const homonimos = await contarHomonimosDoUsuario(trx, organizationId, userId);
    const contatos = await separarContatos(trx, organizationId, {
      id: userId,
      nome: titular.name,
      emails: [titular.email],
      telefones: titular.phone ? [titular.phone] : [],
    });
    ({ textoJobId } = await limparTextos(trx, organizationId, {
      kind: "usuario",
      subjectId: userId,
      actorUserId: input.actorUserId,
      ids: {
        emails: contatos.emails,
        phones: contatos.telefones,
        doubtEmails: contatos.emailsEmDuvida,
        doubtPhones: contatos.telefonesEmDuvida,
        names: homonimos > 0 ? [] : [titular.name],
        doubtNames: homonimos > 0 ? [titular.name] : [],
      },
      naHora: input.textosNaHora,
      purga: {
        entityIds: vinculo?.account_link_id ? [userId, vinculo.account_link_id] : [userId],
        localUserIds: [userId],
        ...(vinculo?.external_id ? { externalIds: [vinculo.external_id] } : {}),
        ...(input.manterNaTrilha ? { keepActions: input.manterNaTrilha } : {}),
      },
    }));
  }

  const row = await trx
    .updateTable("users")
    .set({
      status: "removido",
      name: "Usuário removido",
      email: `removido+${userId}@cmcrm.invalid`,
      phone: null,
      job_title: null,
      team_id: null,
      permission_profile_id: null,
      removed_at: now,
      removed_by_user_id: input.actorUserId,
      deactivated_at: now,
      deactivated_by_user_id: input.actorUserId,
      /**
       * A credencial vai junto com os dados pessoais. `password_hash` nulo é o estado de "conta
       * sem senha" — `comparePasswords` recusa, e o login responde o mesmo que para senha errada.
       * `must_change_password` volta a `false`: afirmar uma pendência que nunca será cumprida seria
       * mentira.
       */
      password_hash: null,
      password_changed_at: null,
      must_change_password: false,
    })
    .where("id", "=", userId)
    .returning(["id", "name", "email", "status", "removed_at as removedAt"])
    .executeTakeFirstOrThrow();

  // O histórico de reuso inteiro sai: hash de senha de quem não troca mais de senha não serve a nada.
  await trx.deleteFrom("password_history").where("user_id", "=", userId).execute();

  // SEC-2, achado 5: IP e user-agent das sessões são dado pessoal. As linhas ficam (já revogadas
  // ou por revogar): o cache de revogação do guard as consulta; só o dado do titular sai.
  await trx
    .updateTable("user_sessions")
    .set({ ip: null, user_agent: null })
    .where("user_id", "=", userId)
    .execute();

  // `iam_*` da conta (R19): vínculo e verificador. Sem eles a conta não entra por caminho nenhum.
  await trx
    .deleteFrom("iam_account_link")
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", userId)
    .execute();
  await trx
    .deleteFrom("iam_contingency_credential")
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", userId)
    .execute();
  await invalidarAcessoDeContingencia(trx, organizationId, userId, { apagarLiberacoes: true });
  // A conta nunca mais é reativada: o desligamento local que ela tinha deixa de ser "origem".
  await clearLocalDeactivation(trx, organizationId, userId);

  await avisarEsquecimentoAoCmpcp(trx, organizationId, userId, now);

  return {
    ...row,
    accountLinkId: vinculo?.account_link_id ?? null,
    externalId: vinculo?.external_id ?? null,
    textoJobId,
  };
}

/**
 * R10, seção 13: o aviso ao CMPCP entra na MESMA transação da eliminação, só se houver par. Leva só
 * identificador e instante; repetir a eliminação (reaplicação) não cria outro.
 */
async function avisarEsquecimentoAoCmpcp(
  trx: Transaction<Database>,
  organizationId: string,
  userId: string,
  erasedAt: string,
): Promise<void> {
  const par = await trx
    .selectFrom("platform_presales_pair")
    .select("id")
    .where("pair_key_encrypted", "is not", null)
    .executeTakeFirst();
  if (!par) return;
  await trx
    .insertInto("pair_erasure_notices")
    .values({
      organization_id: organizationId,
      origin: "cmcrm",
      user_id: userId,
      erased_at: erasedAt,
    })
    .onConflict((oc) => oc.columns(["organization_id", "origin", "user_id"]).doNothing())
    .execute();
}

/** Grava um evento de P07 NA TRANSAÇÃO do efeito. `payload` só leva ids e códigos curtos. */
export async function enqueueProductEvent(
  trx: Transaction<Database>,
  event: {
    organizationId: string;
    eventType: "local_deactivation" | "local_erasure";
    localUserId: string;
    actorLocalUserId: string | null;
    payload?: Record<string, string | number | boolean | null>;
  },
): Promise<string> {
  const eventId = randomUUID();
  await trx
    .insertInto("iam_event_outbox")
    .values({
      organization_id: event.organizationId,
      event_id: eventId,
      event_type: event.eventType,
      local_user_id: event.localUserId,
      actor_local_user_id: event.actorLocalUserId,
      payload: JSON.stringify(event.payload ?? {}),
    })
    .execute();
  return eventId;
}

/** A conta foi desligada por um administrador DESTE produto e ainda não foi reativada? */
export async function wasLocallyDeactivated(
  trx: Transaction<Database>,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const row = await trx
    .selectFrom("iam_event_outbox")
    .select("id")
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", userId)
    .where("event_type", "=", "local_deactivation")
    .where("cleared_at", "is", null)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** Encerra a vida do desligamento local como origem (reativação ou eliminação da conta). */
export async function clearLocalDeactivation(
  trx: Transaction<Database>,
  organizationId: string,
  userId: string,
): Promise<void> {
  await trx
    .updateTable("iam_event_outbox")
    .set({ cleared_at: new Date().toISOString() })
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", userId)
    .where("event_type", "=", "local_deactivation")
    .where("cleared_at", "is", null)
    .execute();
}
