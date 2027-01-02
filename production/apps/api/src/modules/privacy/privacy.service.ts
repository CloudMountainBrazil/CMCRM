import {
  Logger,
  ConflictException,
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  findRetentionDataType,
  RETENTION_DATA_TYPES,
  lerTrabalhoDeTexto,
  listarTrabalhosDeTexto,
  conversasDoTitular,
  nomesDoTitular,
  descartarDemandaRetida,
  listarDemandasRetidas,
  alvoDaPurga,
  repetirTrabalhoDeTexto,
  rodarTrabalhoDeTexto,
  encerrarTrabalhoSemConferir,
  withTenant,
  type Database,
  type MotivoDeEncerramento,
  ressalvaAoTitular,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { inserirEvento } from "../audit/audit-event.service.js";
import { chaveAusente } from "./chave-ausente.js";
import { alcanceNoTexto } from "./erasure-avisos.js";
import { idsDaTroca, limparTextos, type LimpezaDeTexto } from "./erasure-texto.js";
import type { CreateDataSubjectRequestDto } from "./dto/create-data-subject-request.dto.js";
import type { UpsertRetentionPolicyDto } from "./dto/upsert-retention-policy.dto.js";
import { PrivacyTemporalClientService } from "./privacy-temporal-client.service.js";

/** Marcador único usado no lugar do dado pessoal, para a anonimização ser reconhecível. */
/** AUD14: no lugar do nome do titular em pedido concluído (a linha guarda só o `subject_id`). */
export const ERASED_SUBJECT_LABEL = "[removido]";
const ANONYMIZED_LABEL = "Titular anonimizado (LGPD)";

export interface OpcoesDaAnonimizacao {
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
      ...limpeza.ilegiveis.map(
        (m) => `${m.lugar}: ${m.vezes} registro(s) ilegível(is), sem conferência.`,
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

/** O que ainda falta depois de anonimizar; a tela mostra esta lista no pedido em andamento. */
type Falta = "trilha" | "livro" | "texto";

function emAndamento(result: object) {
  const falta: Falta[] =
    "textoJobId" in result ? ["trilha", "livro", "texto"] : ["trilha", "livro"];
  return JSON.stringify({ ...result, fase: FASE_ANONIMIZADO, falta });
}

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
  delete resto.falta;
  return resto as Record<string, unknown> & { auditEntityIds?: string[]; textoJobId?: string };
}

interface Fechamento {
  em: string;
  motivo?: string;
  semAbrir?: Record<string, number>;
  ilegiveis?: Record<string, number>;
}

/** A ressalva ao titular de um pedido encerrado sem abrir tudo, inclusive os encerrados antes. */
function ressalvaDoPedido(kind: string, result: unknown): string | null {
  const r = (typeof result === "string" ? JSON.parse(result) : result) as {
    encerramento?: Fechamento;
    encerradoSemConferir?: Fechamento;
  } | null;
  const fechado = r?.encerramento ?? r?.encerradoSemConferir;
  if (!fechado) return null;
  return ressalvaAoTitular({
    pedido: kind as "acesso" | "portabilidade" | "esquecimento",
    em: fechado.em,
    motivo: fechado.motivo,
    lugares: fechado.semAbrir ?? fechado.ilegiveis,
  });
}

/** O que a troca procura: o que é só do titular sai; o compartilhado só é contado. */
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
    const linhas = await withTenant(this.db, tenantContext, (trx) =>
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
          sql<boolean>`(data_subject_requests.subject_label = ${ERASED_SUBJECT_LABEL}
            or exists (select 1 from people p where p.id = data_subject_requests.subject_id and p.anonymized_at is not null)
            or exists (select 1 from leads l where l.id = data_subject_requests.subject_id and l.anonymized_at is not null))`.as(
            "subjectErased",
          ),
        ])
        .orderBy("data_subject_requests.created_at", "desc")
        .limit(200)
        .execute(),
    );
    return linhas.map((l) => ({ ...l, ressalva: ressalvaDoPedido(l.kind, l.result) }));
  }

  /**
   * Registra o pedido. Não executa nada — separar "pedido" de "execução" é o que permite ao
   * encarregado revisar antes de uma ação irreversível, e é o que torna o registro utilizável
   * como prova (existe pedido pendente, com data, mesmo que a execução venha depois).
   */
  async createDataSubjectRequest(tenantContext: TenantContext, dto: CreateDataSubjectRequestDto) {
    if (dto.subjectType === "usuario" && dto.kind === "esquecimento") {
      throw new BadRequestException("a eliminação de um usuário é feita na tela de Usuários");
    }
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
      await inserirEvento(trx, tenantContext, {
        action: "privacy.request_assigned",
        entityTable: "data_subject_requests",
        entityId: requestId,
        detalhes: { responsavel: userId },
      });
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
        .forUpdate()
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
          ? await this.anonymizePerson(trx, request.subject_id)
          : await this.anonymizeLead(trx, request.subject_id));
      if (!retomada) {
        await trx
          .updateTable("data_subject_requests")
          .set({ result: emAndamento(result) })
          .where("id", "=", requestId)
          .execute();
        // Na transação da anonimização: sem ela não há linha. A retomada não anonimiza de novo.
        await inserirEvento(trx, tenantContext, {
          action: "privacy.forget",
          entityTable: "data_subject_requests",
          entityId: requestId,
        });
      }

      // AUD14: todo pedido do titular perde o nome ANTES da ocultação da trilha — este UPDATE
      // grava o valor antigo em `audit_log`, e só a ocultação que vem depois o alcança.
      await trx
        .updateTable("data_subject_requests")
        .set({ subject_label: ERASED_SUBJECT_LABEL })
        .where("subject_id", "=", request.subject_id as string)
        .execute();
      await this.tirarRespostas(trx, request.subject_id as string);

      return { result, requestId, request };
    }).then(async ({ result, request }) => {
      const fullResult = await this.apagarForaDoBanco(tenantContext, requestId, result, {
        kind: request.subject_type === "pessoa" ? "pessoa" : "lead",
        subjectId: request.subject_id as string,
        requestId,
      });
      const jobId = (result as { textoJobId?: string }).textoJobId;
      const andando = Boolean(jobId);

      const atualizado = await withTenant(this.db, tenantContext, async (trx) => {
        if (andando) {
          // Texto ainda por trocar: o pedido NÃO está concluído. Quem conclui é o fim do trabalho.
          return trx
            .updateTable("data_subject_requests")
            .set({
              subject_label: ERASED_SUBJECT_LABEL,
              executed_by_user_id: tenantContext.actorUserId ?? null,
              result: JSON.stringify({ ...fullResult, fase: FASE_ANONIMIZADO, falta: ["texto"] }),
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
      return atualizado;
    });
  }

  listarDemandasRetidas(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) => listarDemandasRetidas(trx));
  }

  async descartarDemanda(tenantContext: TenantContext, demandId: string) {
    const ok = await withTenant(this.db, tenantContext, async (trx) => {
      const feito = await descartarDemandaRetida(trx, demandId);
      if (feito) {
        await inserirEvento(trx, tenantContext, {
          action: "privacy.erasure_demand_discarded",
          entityTable: "presales_demands",
          entityId: demandId,
        });
      }
      return feito;
    });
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
    // A troca roda aqui, com a conta do programa; o workflow não executa trabalho nenhum.
    const org = tenantContext.organizationId;
    return rodarTrabalhoDeTexto(this.db, org, jobId, {
      purgar: () => this.ocultarTrilhaDaTroca(tenantContext, jobId, "purga"),
    });
  }

  /** A rotina auditada do produto: só oculta o dado pessoal, nunca apaga linha. */
  private async ocultarTrilhaDaTroca(
    tenantContext: TenantContext,
    jobId: string,
    campo: "purga" | "reocultar",
  ) {
    const alvo = await withTenant(this.db, tenantContext, (trx) => alvoDaPurga(trx, jobId, campo));
    if (!alvo)
      throw new ConflictException("A ocultação na trilha desta troca não pôde ser conferida.");
    const { entityIds, ...extra } = alvo;
    await this.temporal.purgeSubjectAudit(tenantContext.organizationId, entityIds, extra);
  }

  async encerrarTroca(
    tenantContext: TenantContext,
    jobId: string,
    input: { motivo: MotivoDeEncerramento; confirmaPerdaDaChave?: boolean },
  ) {
    const feito = await this.tentarEncerrarTroca(tenantContext, jobId, input, false);
    if (feito) return feito;
    // A ocultação roda em outra conexão, fora da transação; o encerramento reconfere tudo depois.
    await this.ocultarTrilhaDaTroca(tenantContext, jobId, "reocultar");
    return (await this.tentarEncerrarTroca(tenantContext, jobId, input, true))!;
  }

  /** `null`: cabe encerrar, mas a trilha ainda precisa ser ocultada. Nada foi gravado. */
  private tentarEncerrarTroca(
    tenantContext: TenantContext,
    jobId: string,
    input: { motivo: MotivoDeEncerramento; confirmaPerdaDaChave?: boolean },
    ocultada: boolean,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      if (!(await lerTrabalhoDeTexto(trx, jobId))) {
        throw new NotFoundException("Não há troca com este identificador.");
      }
      const r = await encerrarTrabalhoSemConferir(trx, jobId, {
        actorUserId: tenantContext.actorUserId ?? null,
        motivo: input.motivo,
        confirmaPerdaDaChave: input.confirmaPerdaDaChave,
        ocultada,
      });
      if (r.feito === "ocultar" && !ocultada) return null;
      if (r.feito !== "ok") {
        if (r.feito === "chave-ausente") throw chaveAusente();
        throw new ConflictException(
          r.feito === "nao-cabe"
            ? "Só se encerra a troca que parou apenas por registro ilegível. Use Continuar a troca."
            : "O pedido deste esquecimento ainda não terminou. Execute o pedido de novo antes de encerrar.",
        );
      }
      await inserirEvento(trx, tenantContext, {
        action: "privacy.erasure_closed_unchecked",
        entityTable: "erasure_text_jobs",
        entityId: jobId,
        detalhes: {
          motivo: input.motivo,
          registros: r.registros,
          perdaConfirmada: r.perdaConfirmada,
        },
      });
      return { encerrada: true as const, ressalva: r.ressalva };
    });
  }

  /** Ainda há texto por trocar? Um trabalho `incompleto` volta para a fila. */
  private limpezaPendente(tenantContext: TenantContext, jobId: string): Promise<boolean> {
    return withTenant(this.db, tenantContext, async (trx) => {
      await repetirTrabalhoDeTexto(trx, jobId);
      const job = await lerTrabalhoDeTexto(trx, jobId);
      if (job === null || job.status === "concluido") return false;
      await inserirEvento(trx, tenantContext, {
        action: "privacy.erasure_resumed",
        entityTable: "erasure_text_jobs",
        entityId: jobId,
      });
      return true;
    });
  }

  async rejectDataSubjectRequest(tenantContext: TenantContext, requestId: string, notes?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const request = await trx
        .selectFrom("data_subject_requests")
        .select(["id", "status", "result"])
        .where("id", "=", requestId)
        .forUpdate()
        .executeTakeFirst();
      if (!request) throw new NotFoundException("pedido não encontrado");
      if (request.status !== "pendente") {
        throw new BadRequestException("pedido já foi concluído ou rejeitado");
      }
      if (lerFaseAnonimizado(request.result)) {
        throw new ConflictException(
          "O esquecimento está em andamento: o cadastro já foi anonimizado e o pedido não pode mais ser recusado. Retome a execução para concluir.",
        );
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
      const result =
        subjectType === "pessoa"
          ? await this.anonymizePerson(trx, subjectId)
          : await this.anonymizeLead(trx, subjectId);

      // AUD14: pedidos anteriores do mesmo titular (ainda pendentes) também perdem o nome.
      await trx
        .updateTable("data_subject_requests")
        .set({ subject_label: ERASED_SUBJECT_LABEL })
        .where("subject_id", "=", subjectId)
        .execute();
      await this.tirarRespostas(trx, subjectId);
      const inserido = await trx
        .insertInto("data_subject_requests")
        .values({
          organization_id: tenantContext.organizationId,
          kind: "esquecimento",
          subject_type: subjectType,
          subject_id: subjectId,
          subject_label: ERASED_SUBJECT_LABEL, // AUD14: concluído nasce sem o nome do titular
          // Só vira "concluido" depois da trilha e do livro (e do texto, pelo worker).
          status: "pendente",
          requested_by_user_id: tenantContext.actorUserId ?? null,
          executed_by_user_id: tenantContext.actorUserId ?? null,
          notes: "anonimização executada diretamente pela Administração",
          // A marca sai quando a purga e o livro terminam (ver o `.then` abaixo).
          result: emAndamento(result),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await inserirEvento(trx, tenantContext, {
        action: "privacy.anonymize",
        entityTable: subjectType === "pessoa" ? "people" : "leads",
        entityId: subjectId,
      });

      return { subjectLabel, requestId: inserido.id, result };
    }).then(async ({ subjectLabel, requestId, result }) => {
      const completo = await this.apagarForaDoBanco(tenantContext, requestId, result, {
        kind: subjectType,
        subjectId,
      });
      // Purga e livro terminaram: tira a marca de "fase anonimizado" do pedido. O resultado
      // gravado NUNCA leva o nome do titular (`subjectLabel` só existe na resposta ao chamador).
      await withTenant(this.db, tenantContext, (trx) =>
        trx
          .updateTable("data_subject_requests")
          .set(
            completo.textoJobId
              ? {
                  result: JSON.stringify({ ...completo, fase: FASE_ANONIMIZADO, falta: ["texto"] }),
                }
              : {
                  status: "concluido",
                  executed_at: new Date().toISOString(),
                  result: JSON.stringify(completo),
                },
          )
          .where("id", "=", requestId)
          .where("status", "=", "pendente")
          .execute(),
      );
      return { subjectType, subjectId, subjectLabel, ...completo };
    });
  }

  /**
   * O que fica fora da transação da anonimização: ocultar a trilha e registrar no livro. Cada
   * passo feito sai de `falta`, então repetir não refaz o que terminou; se um falhar, o pedido
   * segue pendente e a resposta diz que está em andamento.
   */
  private async apagarForaDoBanco(
    tenantContext: TenantContext,
    requestId: string,
    result: {
      auditEntityIds?: unknown;
      auditEntriesDeleted?: unknown;
      textoJobId?: unknown;
    } & object,
    titular: { kind: "pessoa" | "lead"; subjectId: string; requestId?: string },
  ) {
    const textoJobId = result.textoJobId as string | undefined;
    let trilha = result.auditEntriesDeleted as number | undefined;
    // As linhas de `audit_log` só existem depois que o trigger commitou.
    if (trilha === undefined) {
      const feito = await this.ocultarTrilha(
        tenantContext.organizationId,
        (result.auditEntityIds as string[] | undefined) ?? [],
      );
      trilha = feito.auditEntriesDeleted;
      await withTenant(this.db, tenantContext, (trx) =>
        trx
          .updateTable("data_subject_requests")
          .set({
            result: JSON.stringify({
              ...result,
              auditEntriesDeleted: trilha,
              fase: FASE_ANONIMIZADO,
              falta: textoJobId ? ["livro", "texto"] : ["livro"],
            }),
          })
          .where("id", "=", requestId)
          .where("status", "=", "pendente")
          .execute(),
      );
    }
    // AUD12, item 2: registro fora do banco (só ids) — sobrevive a um restore de dump.
    try {
      await this.temporal.recordErasure({
        organizationId: tenantContext.organizationId,
        ...titular,
      });
    } catch (erro) {
      new Logger(PrivacyService.name).error(
        `registro no livro de eliminações falhou (${erro instanceof Error ? erro.name : "desconhecido"})`,
      );
      throw new ConflictException(
        "O esquecimento está em andamento: o cadastro já foi anonimizado, mas o registro no livro de eliminações não terminou. Repita a execução para concluir.",
      );
    }
    return { ...result, textoJobId, auditEntriesDeleted: trilha ?? 0 };
  }

  /**
   * A ocultação roda depois do commit, numa transação própria: se falhar, nada dela fica pela
   * metade, o cadastro já está anonimizado e repetir a ação retoma daqui. A tela diz isso.
   */
  private async ocultarTrilha(organizationId: string, entityIds: string[]) {
    try {
      return await this.temporal.purgeSubjectAudit(organizationId, entityIds);
    } catch (erro) {
      // Só o tipo do erro: a mensagem pode citar o dado do titular.
      new Logger(PrivacyService.name).error(
        `ocultação da trilha falhou (${erro instanceof Error ? erro.name : "desconhecido"})`,
      );
      throw new ConflictException(
        "O cadastro já foi anonimizado, mas a ocultação na trilha de auditoria não terminou: o nome ainda pode aparecer nela. Repita a execução para concluir.",
      );
    }
  }

  /** A resposta dada em pedidos anteriores é texto livre e pode citar o titular eliminado. */
  private async tirarRespostas(trx: Transaction<Database>, subjectId: string) {
    await trx
      .updateTable("data_subject_requests")
      .set({ result: sql`result #- '{entrega,resposta}' #- '{encerramento,motivo}'` })
      .where("subject_id", "=", subjectId)
      .where("kind", "<>", "esquecimento")
      .execute();
  }

  private async resolveSubjectLabel(
    trx: Transaction<Database>,
    subjectType: string,
    subjectId: string,
  ): Promise<string> {
    if (subjectType === "usuario") {
      const user = await trx
        .selectFrom("users")
        .select("name")
        .where("id", "=", subjectId)
        .executeTakeFirst();
      if (!user) throw new NotFoundException("usuário não encontrado");
      return user.name;
    }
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
      .forUpdate()
      .where("id", "=", personId)
      .executeTakeFirst();
    if (!person) throw new NotFoundException("pessoa não encontrada");
    if (person.anonymized_at) throw new BadRequestException("pessoa já foi anonimizada");

    const emails = person.emails ?? [];
    const phones = person.phones ?? [];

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
    const communications = await conversasDoTitular(trx, person.organization_id, personId, nomes);
    if (communications.length > 0) {
      await trx.deleteFrom("communications").where("id", "in", communications).execute();
    }

    const limpeza = await limparTextos(trx, person.organization_id, {
      kind: "pessoa",
      subjectId: personId,
      actorUserId: null,
      ids: idsDaTroca(nomes),
      alcance: () => alcanceNoTexto(trx, person.organization_id, titular),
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
        // 0219: nascimento sem ano, lembrete e redes.
        birth_day: null,
        birth_month: null,
        birthday_reminder: false,
        social_links: [],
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

    // R4-3-006: a foto sai do banco, original e miniatura.
    await trx.deleteFrom("record_photos").where("person_id", "=", personId).execute();

    // O mesmo texto livre no vínculo com a empresa (`company_people`).
    await trx
      .updateTable("company_people")
      .set({ title: null, department: null })
      .where("person_id", "=", personId)
      .execute();

    await this.clearCustomFieldText(trx, "person", personId);

    return {
      anonymized: "pessoa",
      communicationsDeleted: communications.length,
      matchedByContact: emails.length + phones.length > 0,
      ...relato(limpeza),
      // Entidades cujas linhas de `audit_log` guardam a versão ORIGINAL do dado pessoal
      // (`to_jsonb(old)`): a própria pessoa e cada thread apagada.
      auditEntityIds: [personId, ...communications],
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
      .forUpdate()
      .where("id", "=", leadId)
      .executeTakeFirst();
    if (!lead) throw new NotFoundException("lead não encontrado");
    if (lead.anonymized_at) throw new BadRequestException("lead já foi anonimizado");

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
    const communications = await conversasDoTitular(trx, lead.organization_id, leadId, nomes);
    if (communications.length > 0) {
      await trx.deleteFrom("communications").where("id", "in", communications).execute();
    }

    const limpeza = await limparTextos(trx, lead.organization_id, {
      kind: "lead",
      subjectId: leadId,
      actorUserId: null,
      ids: idsDaTroca(nomes),
      alcance: () => alcanceNoTexto(trx, lead.organization_id, titular),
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

    return {
      anonymized: "lead",
      communicationsDeleted: communications.length,
      ...relato(limpeza),
      auditEntityIds: [leadId, ...communications],
    };
  }
}
