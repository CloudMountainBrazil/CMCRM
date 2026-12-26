import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  findRetentionDataType,
  RETENTION_DATA_TYPES,
  lerTrabalhoDeTexto,
  listarTrabalhosDeTexto,
  nomesDoTitular,
  descartarDemandaRetida,
  listarDemandasRetidas,
  repetirTrabalhoDeTexto,
  withTenant,
  mascararTrilha,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { alcanceNoTexto } from "./erasure-avisos.js";
import { limparTextos, type LimpezaDeTexto } from "./erasure-texto.js";
import { iniciarLimpezaDeTexto } from "./erasure-texto-temporal.js";
import type { CreateDataSubjectRequestDto } from "./dto/create-data-subject-request.dto.js";
import type { UpsertRetentionPolicyDto } from "./dto/upsert-retention-policy.dto.js";
import { PrivacyTemporalClientService } from "./privacy-temporal-client.service.js";

/** Marcador único usado no lugar do dado pessoal, para a anonimização ser reconhecível. */
/** AUD14: no lugar do nome do titular em pedido concluído (a linha guarda só o `subject_id`). */
export const ERASED_SUBJECT_LABEL = "[removido]";
const ANONYMIZED_LABEL = "Titular anonimizado (LGPD)";

export interface OpcoesDaAnonimizacao {
  /** Pedido que a linha ocultada da trilha aponta. */
  pedidoId?: string;
  /** Reaplicação pós-restore: troca tudo na transação, sem segundo plano. */
  textosNaHora?: boolean;
}

/** O que a troca de texto disse, no formato do resultado do pedido: só o conferido. */
function relato(limpeza: LimpezaDeTexto) {
  return {
    freeTextScrubbed: limpeza.report,
    trocas: limpeza.trocas,
    podeFicar: [
      ...(limpeza.alcance?.podeFicar ?? []),
      ...limpeza.restam.map(
        (m) => `${m.lugar}: ${m.vezes} registro(s) ainda citam depois da troca.`,
      ),
    ],
    ...(limpeza.textoJobId ? { textoJobId: limpeza.textoJobId } : {}),
  };
}

/**
 * Fase 1 do doc 14 — LGPD, a área que o §4.1 registrou como **zero linhas** no repositório
 * inteiro. Este serviço cobre três coisas distintas que costumam ser confundidas:
 *
 * 1. **Retenção**: prazo por tipo de dado, configurado pela organização. Quem apaga é a
 *    varredura no worker do Temporal (`privacy/retention-sweep.ts`) — aqui só se define a
 *    política e se dispara a execução.
 * 2. **Direito do titular** (art. 18): o pedido é registrado ANTES de ser executado, com quem
 *    pediu e sobre quem, porque a prova de conformidade é o registro, não o efeito.
 * 3. **Anonimização**: substituir o dado pessoal preservando a linha. Apagar o contato levaria
 *    junto o histórico comercial (oportunidades, valores, funil) que não é dado pessoal e que
 *    a organização tem obrigação legítima de manter.
 */
/** Marca gravada em `data_subject_requests.result` entre o commit da anonimização e o fim da purga. */
const FASE_ANONIMIZADO = "anonimizado-purga-pendente";

/**
 * Lê o resultado parcial de uma eliminação que anonimizou mas não terminou a purga/livro.
 * Devolve `null` quando não há marca (pedido novo ou já concluído por inteiro).
 */
function lerFaseAnonimizado(valor: unknown):
  | (Record<string, unknown> & {
      auditEntityIds?: string[];
      textoJobId?: string;
    })
  | null {
  let obj: unknown = valor;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  if (o.fase !== FASE_ANONIMIZADO) return null;
  const resto = { ...o };
  delete resto.fase;
  return resto as Record<string, unknown> & { auditEntityIds?: string[]; textoJobId?: string };
}

const porQuem = (subjectId: string, opts: { pedidoId?: string }) =>
  opts.pedidoId
    ? ({ tipo: "pedido", id: opts.pedidoId, titular: subjectId } as const)
    : ({ tipo: "titular", id: subjectId, titular: subjectId } as const);

/** O que a troca procura: o que é só do titular sai; o compartilhado só é contado. */
const idsDaTroca = (t: Awaited<ReturnType<typeof nomesDoTitular>>) => ({
  emails: t.emails,
  phones: t.telefones,
  names: t.nomes,
  doubtNames: t.nomesEmDuvida,
  doubtEmails: t.emailsEmDuvida,
  doubtPhones: t.telefonesEmDuvida,
});

@Injectable()
export class PrivacyService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PrivacyTemporalClientService)
    private readonly temporal: PrivacyTemporalClientService,
  ) {}

  /**
   * Devolve o catálogo inteiro, com a política salva quando existe e o padrão sugerido quando
   * não. Nada é gravado só por abrir a tela — política só nasce quando o admin salva, e nasce
   * do jeito que ele escolheu.
   */
  async listRetentionPolicies(tenantContext: TenantContext) {
    const saved = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("data_retention_policies")
        .select([
          "id",
          "data_type as dataType",
          "retention_days as retentionDays",
          "enabled",
          "updated_at as updatedAt",
        ])
        .execute(),
    );
    const byType = new Map(saved.map((p) => [p.dataType, p]));

    return RETENTION_DATA_TYPES.map((definition) => {
      const policy = byType.get(definition.key);
      return {
        dataType: definition.key,
        label: definition.label,
        description: definition.description,
        defaultDays: definition.defaultDays,
        hasStoredFiles: definition.hasStoredFiles ?? false,
        configured: policy !== undefined,
        retentionDays: policy?.retentionDays ?? definition.defaultDays,
        enabled: policy?.enabled ?? false,
        updatedAt: policy?.updatedAt ?? null,
      };
    });
  }

  async upsertRetentionPolicy(
    tenantContext: TenantContext,
    dataType: string,
    dto: UpsertRetentionPolicyDto,
  ) {
    const definition = findRetentionDataType(dataType);
    if (!definition) {
      throw new BadRequestException(`tipo de dado sem política de retenção suportada: ${dataType}`);
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("data_retention_policies")
        .select("id")
        .where("data_type", "=", dataType)
        .executeTakeFirst();

      if (existing) {
        return trx
          .updateTable("data_retention_policies")
          .set({
            retention_days: dto.retentionDays,
            enabled: dto.enabled,
            updated_by_user_id: tenantContext.actorUserId ?? null,
            updated_at: new Date().toISOString(),
          })
          .where("id", "=", existing.id)
          .returning(["id", "data_type as dataType", "retention_days as retentionDays", "enabled"])
          .executeTakeFirstOrThrow();
      }

      return trx
        .insertInto("data_retention_policies")
        .values({
          organization_id: tenantContext.organizationId,
          data_type: dataType,
          retention_days: dto.retentionDays,
          enabled: dto.enabled,
          updated_by_user_id: tenantContext.actorUserId ?? null,
        })
        .returning(["id", "data_type as dataType", "retention_days as retentionDays", "enabled"])
        .executeTakeFirstOrThrow();
    });
  }

  async listDataSubjectRequests(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("data_subject_requests")
        .leftJoin(
          "users as requester",
          "requester.id",
          "data_subject_requests.requested_by_user_id",
        )
        .leftJoin("users as executor", "executor.id", "data_subject_requests.executed_by_user_id")
        .leftJoin(
          "users as responsible",
          "responsible.id",
          "data_subject_requests.responsible_user_id",
        )
        .select([
          "data_subject_requests.id",
          "data_subject_requests.kind",
          "data_subject_requests.subject_type as subjectType",
          "data_subject_requests.subject_id as subjectId",
          "data_subject_requests.subject_label as subjectLabel",
          "data_subject_requests.status",
          "data_subject_requests.notes",
          "data_subject_requests.result",
          "data_subject_requests.executed_at as executedAt",
          "data_subject_requests.created_at as createdAt",
          "requester.name as requestedByName",
          "executor.name as executedByName",
          "data_subject_requests.responsible_user_id as responsibleUserId",
          "responsible.name as responsibleName",
        ])
        .orderBy("data_subject_requests.created_at", "desc")
        .limit(200)
        .execute(),
    );
  }

  /**
   * Registra o pedido. Não executa nada — separar "pedido" de "execução" é o que permite ao
   * encarregado revisar antes de uma ação irreversível, e é o que torna o registro utilizável
   * como prova (existe pedido pendente, com data, mesmo que a execução venha depois).
   */
  async createDataSubjectRequest(tenantContext: TenantContext, dto: CreateDataSubjectRequestDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const subjectLabel = await this.resolveSubjectLabel(trx, dto.subjectType, dto.subjectId);
      if (dto.responsibleUserId)
        await this.exigirUsuarioAtivo(trx, tenantContext, dto.responsibleUserId);
      return trx
        .insertInto("data_subject_requests")
        .values({
          organization_id: tenantContext.organizationId,
          kind: dto.kind,
          subject_type: dto.subjectType,
          subject_id: dto.subjectId,
          subject_label: subjectLabel,
          status: "pendente",
          requested_by_user_id: tenantContext.actorUserId ?? null,
          notes: dto.notes ?? null,
          responsible_user_id: dto.responsibleUserId ?? null,
        })
        .returning([
          "id",
          "kind",
          "subject_type as subjectType",
          "subject_id as subjectId",
          "subject_label as subjectLabel",
          "status",
        ])
        .executeTakeFirstOrThrow();
    });
  }

  /** Define quem atende um pedido ainda pendente. */
  async assignDataSubjectRequest(tenantContext: TenantContext, requestId: string, userId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.exigirUsuarioAtivo(trx, tenantContext, userId);
      const atualizado = await trx
        .updateTable("data_subject_requests")
        .set({ responsible_user_id: userId })
        .where("id", "=", requestId)
        .where("organization_id", "=", tenantContext.organizationId)
        .where("status", "=", "pendente")
        .returning(["id", "responsible_user_id as responsibleUserId"])
        .executeTakeFirst();
      if (!atualizado) throw new NotFoundException("Pedido pendente não encontrado.");
      return atualizado;
    });
  }

  private async exigirUsuarioAtivo(
    trx: Transaction<Database>,
    tenantContext: TenantContext,
    userId: string,
  ): Promise<void> {
    const usuario = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", userId)
      .where("organization_id", "=", tenantContext.organizationId)
      .where("status", "=", "ativo")
      .executeTakeFirst();
    if (!usuario) throw new BadRequestException("Escolha como responsável um usuário ativo.");
  }

  /**
   * Executa o direito ao esquecimento: anonimiza o titular e apaga as comunicações em que ele
   * é o interlocutor (o corpo das mensagens é dado pessoal e não sobrevive à anonimização do
   * cadastro). O histórico comercial — oportunidades, valores, etapas — permanece, agora sem
   * vínculo com uma pessoa identificável.
   */
  async executeForgetRequest(tenantContext: TenantContext, requestId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const request = await trx
        .selectFrom("data_subject_requests")
        .selectAll()
        .where("id", "=", requestId)
        .executeTakeFirst();
      if (!request) throw new NotFoundException("pedido não encontrado");
      if (request.status !== "pendente") {
        throw new BadRequestException("pedido já foi concluído ou rejeitado");
      }
      if (request.kind !== "esquecimento") {
        throw new BadRequestException(
          "só pedidos de esquecimento são executados por aqui — acesso e portabilidade usam a exportação de dados",
        );
      }
      if (!request.subject_id) throw new BadRequestException("pedido sem titular identificado");

      // Piloto cloudflare (15/12/2026): se a execução anterior anonimizou e commitou, mas a purga
      // da trilha ou o livro falhou, o pedido segue "pendente" com a marca FASE_ANONIMIZADO. A
      // retentativa NÃO anonimiza de novo (cairia em "já foi anonimizada" e o dado pessoal ficaria
      // na trilha para sempre): retoma da purga com os mesmos ids.
      const retomada = lerFaseAnonimizado(request.result);
      const result =
        retomada ??
        (request.subject_type === "pessoa"
          ? await this.anonymizePerson(trx, request.subject_id, { pedidoId: requestId })
          : await this.anonymizeLead(trx, request.subject_id, { pedidoId: requestId }));
      if (!retomada) {
        await trx
          .updateTable("data_subject_requests")
          .set({ result: JSON.stringify({ ...result, fase: FASE_ANONIMIZADO }) })
          .where("id", "=", requestId)
          .execute();
      }

      // O valor antigo do pedido (nome, resposta) também não vai para a linha nova da trilha.
      // Na retomada o nome já saiu na primeira transação: não há o que ocultar.
      if (!retomada) await mascararTrilha(trx, true);
      // AUD14: todo pedido do titular perde o nome ANTES da ocultação da trilha — este UPDATE
      // grava o valor antigo em `audit_log`, e só a ocultação que vem depois o alcança.
      await trx
        .updateTable("data_subject_requests")
        .set({ subject_label: ERASED_SUBJECT_LABEL })
        .where("subject_id", "=", request.subject_id as string)
        .execute();
      await this.tirarRespostas(trx, request.subject_id as string);
      if (!retomada) await mascararTrilha(trx, false);

      return { result, requestId, request };
    }).then(async ({ result, request }) => {
      // Fora da transação de propósito: as linhas de `audit_log` só existem depois que o
      // trigger commitou. Sem este passo, a versão ORIGINAL do dado pessoal (nome, e-mails,
      // telefones, preview das mensagens) continuaria no ledger e o pedido estaria marcado
      // como concluído sem que a remoção tivesse acontecido — achado ALTO da revisão de
      // segurança desta fase.
      // Com volume, a trilha é ocultada pelo worker, antes da troca: a requisição só enfileira.
      const trail = (result as { textoJobId?: string }).textoJobId
        ? { auditEntriesDeleted: 0 }
        : await this.temporal.purgeSubjectAudit(
            tenantContext.organizationId,
            result.auditEntityIds ?? [],
          );
      // AUD12, item 2: registro fora do banco (só ids) — sobrevive a um restore de dump.
      await this.temporal.recordErasure({
        organizationId: tenantContext.organizationId,
        kind: request.subject_type === "pessoa" ? "pessoa" : "lead",
        subjectId: request.subject_id as string,
        requestId,
      });
      const fullResult = { ...result, auditEntriesDeleted: trail.auditEntriesDeleted };
      const jobId = (result as { textoJobId?: string }).textoJobId;
      const andando = jobId ? await this.limpezaPendente(tenantContext, jobId) : false;

      const atualizado = await withTenant(this.db, tenantContext, async (trx) => {
        if (andando) {
          // Texto ainda por trocar: o pedido NÃO está concluído. Quem conclui é o fim do trabalho.
          return trx
            .updateTable("data_subject_requests")
            .set({
              subject_label: ERASED_SUBJECT_LABEL,
              executed_by_user_id: tenantContext.actorUserId ?? null,
              result: JSON.stringify({ ...fullResult, fase: FASE_ANONIMIZADO }),
            })
            .where("id", "=", requestId)
            .returning([
              "id",
              "status",
              "executed_at as executedAt",
              "result",
              "subject_label as subjectLabel",
            ])
            .executeTakeFirstOrThrow();
        }
        return trx
          .updateTable("data_subject_requests")
          .set({
            status: "concluido",
            // AUD14: o pedido concluído não guarda o nome do titular eliminado, só o id.
            subject_label: ERASED_SUBJECT_LABEL,
            executed_at: new Date().toISOString(),
            executed_by_user_id: tenantContext.actorUserId ?? null,
            result: JSON.stringify(fullResult),
          })
          .where("id", "=", requestId)
          .returning([
            "id",
            "status",
            "executed_at as executedAt",
            "result",
            "subject_label as subjectLabel",
          ])
          .executeTakeFirstOrThrow();
      });
      // Só depois de gravar: o trabalho conclui o pedido ao terminar e não pode ser sobrescrito.
      if (andando) await iniciarLimpezaDeTexto(tenantContext.organizationId, jobId!);
      return atualizado;
    });
  }

  listarDemandasRetidas(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) => listarDemandasRetidas(trx));
  }

  async descartarDemanda(tenantContext: TenantContext, demandId: string) {
    const ok = await withTenant(this.db, tenantContext, (trx) =>
      descartarDemandaRetida(trx, demandId),
    );
    if (!ok) throw new NotFoundException("Não há demanda que falhou para descartar.");
    return { descartada: true as const };
  }

  listarTrocas(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) => listarTrabalhosDeTexto(trx));
  }

  async continuarTroca(tenantContext: TenantContext, jobId: string) {
    if (!(await this.limpezaPendente(tenantContext, jobId))) {
      throw new NotFoundException("Não há troca pendente com este identificador.");
    }
    await iniciarLimpezaDeTexto(tenantContext.organizationId, jobId);
    return withTenant(this.db, tenantContext, (trx) => lerTrabalhoDeTexto(trx, jobId));
  }

  /** Ainda há texto por trocar? Um trabalho `incompleto` volta para a fila. */
  private limpezaPendente(tenantContext: TenantContext, jobId: string): Promise<boolean> {
    return withTenant(this.db, tenantContext, async (trx) => {
      await repetirTrabalhoDeTexto(trx, jobId);
      const job = await lerTrabalhoDeTexto(trx, jobId);
      return job !== null && job.status !== "concluido";
    });
  }

  async rejectDataSubjectRequest(tenantContext: TenantContext, requestId: string, notes?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const request = await trx
        .selectFrom("data_subject_requests")
        .select(["id", "status"])
        .where("id", "=", requestId)
        .executeTakeFirst();
      if (!request) throw new NotFoundException("pedido não encontrado");
      if (request.status !== "pendente") {
        throw new BadRequestException("pedido já foi concluído ou rejeitado");
      }
      return trx
        .updateTable("data_subject_requests")
        .set({
          status: "rejeitado",
          executed_at: new Date().toISOString(),
          executed_by_user_id: tenantContext.actorUserId ?? null,
          ...(notes !== undefined ? { notes } : {}),
        })
        .where("id", "=", requestId)
        .returning(["id", "status", "notes"])
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Anonimização direta de um contato, sem passar por pedido formal — usada quando o próprio
   * operador decide limpar um cadastro. Registra o pedido correspondente já concluído, para
   * que toda anonimização apareça no mesmo lugar, independentemente de como começou.
   */
  async anonymizeContact(
    tenantContext: TenantContext,
    subjectType: "pessoa" | "lead",
    subjectId: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // Retomada (piloto 15/12/2026): pedido direto anterior que anonimizou e commitou mas não
      // concluiu a purga/livro — ver `lerFaseAnonimizado`.
      const pendente = await trx
        .selectFrom("data_subject_requests")
        .select(["id", "result"])
        .where("subject_id", "=", subjectId)
        .where("kind", "=", "esquecimento")
        .where("status", "in", ["concluido", "pendente"])
        .orderBy("executed_at", "desc")
        .execute()
        .then((rows) => {
          for (const r of rows) {
            const fase = lerFaseAnonimizado(r.result);
            if (fase) return { id: r.id, result: fase };
          }
          return null;
        });
      if (pendente) {
        return {
          subjectLabel: ERASED_SUBJECT_LABEL,
          requestId: pendente.id,
          result: pendente.result,
        };
      }
      const subjectLabel = await this.resolveSubjectLabel(trx, subjectType, subjectId);
      const pedidoId = randomUUID();
      const result =
        subjectType === "pessoa"
          ? await this.anonymizePerson(trx, subjectId, { pedidoId })
          : await this.anonymizeLead(trx, subjectId, { pedidoId });

      await mascararTrilha(trx, true);
      // AUD14: pedidos anteriores do mesmo titular (ainda pendentes) também perdem o nome.
      await trx
        .updateTable("data_subject_requests")
        .set({ subject_label: ERASED_SUBJECT_LABEL })
        .where("subject_id", "=", subjectId)
        .execute();
      await this.tirarRespostas(trx, subjectId);
      await mascararTrilha(trx, false);
      const inserido = await trx
        .insertInto("data_subject_requests")
        .values({
          id: pedidoId,
          organization_id: tenantContext.organizationId,
          kind: "esquecimento",
          subject_type: subjectType,
          subject_id: subjectId,
          subject_label: ERASED_SUBJECT_LABEL, // AUD14: concluído nasce sem o nome do titular
          status: "textoJobId" in result ? "pendente" : "concluido",
          requested_by_user_id: tenantContext.actorUserId ?? null,
          executed_by_user_id: tenantContext.actorUserId ?? null,
          executed_at: new Date().toISOString(),
          notes: "anonimização executada diretamente pela Administração",
          // A marca sai quando a purga e o livro terminam (ver o `.then` abaixo).
          result: JSON.stringify({ ...result, fase: FASE_ANONIMIZADO }),
        })
        .returning("id")
        .executeTakeFirstOrThrow();

      return { subjectLabel, requestId: inserido.id, result };
    }).then(async ({ subjectLabel, requestId, result }) => {
      const trail = (result as { textoJobId?: string }).textoJobId
        ? { auditEntriesDeleted: 0 }
        : await this.temporal.purgeSubjectAudit(
            tenantContext.organizationId,
            (result.auditEntityIds as string[] | undefined) ?? [],
          );
      await this.temporal.recordErasure({
        organizationId: tenantContext.organizationId,
        kind: subjectType,
        subjectId,
      });
      // Purga e livro terminaram: tira a marca de "fase anonimizado" do pedido. O resultado
      // gravado NUNCA leva o nome do titular (`subjectLabel` só existe na resposta ao chamador).
      const completo = { ...result, auditEntriesDeleted: trail.auditEntriesDeleted };
      await withTenant(this.db, tenantContext, (trx) =>
        trx
          .updateTable("data_subject_requests")
          .set({
            result: JSON.stringify(
              completo.textoJobId ? { ...completo, fase: FASE_ANONIMIZADO } : completo,
            ),
          })
          .where("id", "=", requestId)
          .where("status", "=", completo.textoJobId ? "pendente" : "concluido")
          .execute(),
      );
      const jobId = completo.textoJobId as string | undefined;
      if (jobId && (await this.limpezaPendente(tenantContext, jobId))) {
        await iniciarLimpezaDeTexto(tenantContext.organizationId, jobId);
      }
      return { subjectType, subjectId, subjectLabel, ...completo };
    });
  }

  /** A resposta dada em pedidos anteriores é texto livre e pode citar o titular eliminado. */
  private async tirarRespostas(trx: Transaction<Database>, subjectId: string) {
    await trx
      .updateTable("data_subject_requests")
      .set({ result: sql`result #- '{entrega,resposta}'` })
      .where("subject_id", "=", subjectId)
      .where("kind", "<>", "esquecimento")
      .execute();
  }

  private async resolveSubjectLabel(
    trx: Transaction<Database>,
    subjectType: string,
    subjectId: string,
  ): Promise<string> {
    if (subjectType === "pessoa") {
      const person = await trx
        .selectFrom("people")
        .select(["name"])
        .where("id", "=", subjectId)
        .executeTakeFirst();
      if (!person) throw new NotFoundException("pessoa não encontrada");
      return person.name;
    }
    const lead = await trx
      .selectFrom("leads")
      .select(["contact_name", "channel_handle"])
      .where("id", "=", subjectId)
      .executeTakeFirst();
    if (!lead) throw new NotFoundException("lead não encontrado");
    return lead.contact_name ?? lead.channel_handle;
  }

  /**
   * Limpa os identificadores diretos (nome, e-mails, telefones) e apaga as comunicações do
   * contato. CRM-RES-A: cargo e departamento (da pessoa e do vínculo com a empresa) também saem —
   * são texto livre e sobreviviam com resto de digitação. Influência e demais enumerações ficam.
   *
   * **Ampliado na Fase 4 do doc 14** (escopo 5). A fase acrescentou campos pessoais a `people`,
   * e vários são identificadores diretos tão fortes quanto o nome — alguns mais:
   *   - `birth_date` é dado pessoal sensível e o próprio escopo manda entrar na retenção;
   *   - `photo_url` e `linkedin_url` identificam a pessoa sozinhos, e o LinkedIn ainda leva a
   *     um perfil com o nome completo, ou seja, sobreviveria à anonimização do nome;
   *   - `assistant_name`/`assistant_phone`/`assistant_email` são dados pessoais **de um
   *     terceiro** que nunca foi o titular do pedido — manter isso depois de um esquecimento
   *     seria manter dado pessoal de alguém que sequer aparece no cadastro;
   *   - `notes` é texto livre digitado por vendedor, o lugar clássico onde nome, telefone e
   *     preferências pessoais acabam anotados.
   *
   * `stance`, `decision_level`, `preferred_channel`, `language` e `timezone` **ficam**, pelo
   * mesmo critério de cargo/departamento: sozinhos não identificam e sustentam o histórico.
   */
  async anonymizePerson(
    trx: Transaction<Database>,
    personId: string,
    opts: OpcoesDaAnonimizacao = {},
  ) {
    const person = await trx
      .selectFrom("people")
      .select(["id", "organization_id", "name", "anonymized_at", "emails", "phones"])
      .where("id", "=", personId)
      .executeTakeFirst();
    if (!person) throw new NotFoundException("pessoa não encontrada");
    if (person.anonymized_at) throw new BadRequestException("pessoa já foi anonimizada");

    const emails = person.emails ?? [];
    const phones = person.phones ?? [];
    // A trilha nasce sem o conteúdo (0184): o valor anterior de cada linha é o dado do titular.
    await mascararTrilha(trx, true, porQuem(personId, opts));

    // AUD12, item 1: o texto livre da organização que cita o titular (e-mail, telefone, nome
    // completo) é varrido AQUI, enquanto os identificadores ainda estão na linha.
    // As conversas do titular saem ANTES da contagem e da troca: o que some não conta como trocado.

    const titular = { id: personId, nome: person.name, emails, telefones: phones };
    const nomes = await nomesDoTitular(trx, person.organization_id, titular);
    // Contato que outro cadastro também tem não leva conversa junto: pode ser a da outra pessoa.
    // Apagar só por `person_id` não basta: `communications` guarda `contact_email`/
    // `contact_phone` próprios e uma thread pode ter chegado sem nunca ter sido vinculada ao
    // cadastro (e-mail de remetente desconhecido, WhatsApp de número novo). Deixar essas
    // threads para trás manteria o e-mail e o telefone do titular no sistema depois de um
    // pedido de esquecimento — ou seja, o pedido não teria sido atendido.
    const communications = await trx
      .selectFrom("communications")
      .select("id")
      .where((eb) => {
        const conditions = [eb("person_id", "=", personId)];
        if (nomes.emails.length > 0) {
          conditions.push(eb("contact_email", "in", nomes.emails));
        }
        if (nomes.telefones.length > 0) {
          conditions.push(eb("contact_phone", "in", nomes.telefones));
        }
        return eb.or(conditions);
      })
      .execute();

    await trx
      .deleteFrom("communications")
      .where((eb) => {
        const conditions = [eb("person_id", "=", personId)];
        if (nomes.emails.length > 0) {
          conditions.push(eb("contact_email", "in", nomes.emails));
        }
        if (nomes.telefones.length > 0) {
          conditions.push(eb("contact_phone", "in", nomes.telefones));
        }
        return eb.or(conditions);
      })
      .execute();

    const limpeza = await limparTextos(trx, person.organization_id, {
      kind: "pessoa",
      subjectId: personId,
      actorUserId: null,
      ids: idsDaTroca(nomes),
      alcance: () => alcanceNoTexto(trx, person.organization_id, titular),
      purga: { entityIds: [personId, ...communications.map((c) => c.id)] },
      naHora: opts.textosNaHora,
    });

    await trx
      .updateTable("people")
      .set({
        name: ANONYMIZED_LABEL,
        emails: [],
        phones: [],
        // Fase 4 do doc 14 — ver a nota do método sobre por que cada um destes sai.
        birth_date: null,
        photo_url: null,
        linkedin_url: null,
        notes: null,
        assistant_name: null,
        assistant_phone: null,
        assistant_email: null,
        // CRM-RES-A (dono, 11/12/2026): cargo e departamento também saem. Texto livre digitado
        // por vendedor ("Diretor [HML68]") sobrevivia à anonimização e continuava identificando.
        title: null,
        department: null,
        anonymized_at: new Date().toISOString(),
      })
      .where("id", "=", personId)
      .execute();

    // O mesmo texto livre no vínculo com a empresa (`company_people`).
    await trx
      .updateTable("company_people")
      .set({ title: null, department: null })
      .where("person_id", "=", personId)
      .execute();

    await this.clearCustomFieldText(trx, "person", personId);
    await mascararTrilha(trx, false);

    return {
      anonymized: "pessoa",
      communicationsDeleted: communications.length,
      matchedByContact: emails.length + phones.length > 0,
      ...relato(limpeza),
      // Entidades cujas linhas de `audit_log` guardam a versão ORIGINAL do dado pessoal
      // (`to_jsonb(old)`): a própria pessoa e cada thread apagada.
      auditEntityIds: [personId, ...communications.map((c) => c.id)],
    };
  }

  private async clearCustomFieldText(
    trx: Transaction<Database>,
    entityType: "lead" | "person",
    entityId: string,
  ) {
    await trx
      .updateTable("custom_field_values")
      .set({ value_text: null })
      .where("entity_type", "=", entityType)
      .where("entity_id", "=", entityId)
      .execute();
  }

  async anonymizeLead(trx: Transaction<Database>, leadId: string, opts: OpcoesDaAnonimizacao = {}) {
    const lead = await trx
      .selectFrom("leads")
      .select(["id", "organization_id", "anonymized_at", "channel_handle", "contact_name"])
      .where("id", "=", leadId)
      .executeTakeFirst();
    if (!lead) throw new NotFoundException("lead não encontrado");
    if (lead.anonymized_at) throw new BadRequestException("lead já foi anonimizado");
    await mascararTrilha(trx, true, porQuem(leadId, opts));

    // Achado da revisão de segurança desta fase: o esquecimento de LEAD deixava as conversas
    // do titular intactas. O lead é justamente quem chegou por WhatsApp/e-mail, e a thread
    // correspondente é ligada por `contact_phone`/`contact_email` (nunca por `person_id`) —
    // então limpar só `leads.channel_handle` deixava o mesmo telefone/e-mail, o preview da
    // última mensagem e todas as mensagens acessíveis em Comunicações.
    const handle = lead.channel_handle;
    // AUD12, item 1: o handle é e-mail ou telefone; o nome do contato só vale se for completo.
    const titular = {
      id: leadId,
      nome: lead.contact_name,
      emails: handle.includes("@") ? [handle] : [],
      telefones: handle.includes("@") ? [] : [handle],
    };
    const nomes = await nomesDoTitular(trx, lead.organization_id, titular);
    // O lead é limpo antes da troca: a mensagem dele sai inteira, não conta como citação.
    // Compartilhado com outro cadastro: a conversa pode ser da outra pessoa, não se apaga.
    // Vazio não é contato: comparar com '' levaria toda conversa gravada com o contato em branco.
    const exclusivo = nomes.emails[0] ?? nomes.telefones[0] ?? "";
    const communications = exclusivo
      ? await trx
          .deleteFrom("communications")
          .where((eb) =>
            eb.or([eb("contact_email", "=", exclusivo), eb("contact_phone", "=", exclusivo)]),
          )
          .returning("id")
          .execute()
      : [];

    const limpeza = await limparTextos(trx, lead.organization_id, {
      kind: "lead",
      subjectId: leadId,
      actorUserId: null,
      ids: idsDaTroca(nomes),
      alcance: () => alcanceNoTexto(trx, lead.organization_id, titular),
      purga: { entityIds: [leadId, ...communications.map((c) => c.id)] },
      naHora: opts.textosNaHora,
    });

    await trx
      .updateTable("leads")
      .set({
        contact_name: ANONYMIZED_LABEL,
        // `channel_handle` É o dado de contato (telefone/e-mail de origem) — precisa sair, mas
        // a coluna é NOT NULL, então recebe um marcador em vez de nulo.
        channel_handle: "anonimizado",
        message: null,
        status_reason: null,
        // `ambiguous_matches` guarda os candidatos correlacionados na triagem — pode conter
        // dado de contato do titular.
        ambiguous_matches: JSON.stringify([]),
        anonymized_at: new Date().toISOString(),
      })
      .where("id", "=", leadId)
      .execute();

    // CRM-R1b: valor de campo personalizado de texto livre do lead (e da pessoa, em anonymizePerson)
    // também identifica o titular; a linha do valor fica, o texto sai.
    await this.clearCustomFieldText(trx, "lead", leadId);

    await mascararTrilha(trx, false);
    return {
      anonymized: "lead",
      communicationsDeleted: communications.length,
      ...relato(limpeza),
      auditEntityIds: [leadId, ...communications.map((c) => c.id)],
    };
  }
}
