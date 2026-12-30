import { createHash, randomUUID } from "node:crypto";
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Kysely } from "kysely";
import { gerarTextoViaGateway } from "ai-gateway";
import {
  reservadorDeSaldoDeIa,
  resolveCmsaasApiKey,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { DocumentsService } from "../documents/documents.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { assertSemConflitoDeEdicao } from "../shared/conflito-de-edicao.js";
import type { ConfirmMeetingActionsDto, SaveMeetingRecordDto } from "./dto/meeting-record.dto.js";
import {
  montarSugestoes,
  normalizar,
  promptDeAcoes,
  type FonteDeTexto,
  type SugestaoDeAcao,
} from "./meeting-actions.js";
import { MeetingsService } from "./meetings.service.js";

const TAREFA_DE_IA = "sistema:briefing-reuniao";
const MAX_TEXTO_PARA_IA = 300_000;

interface AnaliseGuardada {
  geradaEm: string;
  fontes: string;
  itens: SugestaoDeAcao[];
}

const assinatura = (fontes: FonteDeTexto[]) =>
  createHash("sha256")
    .update(JSON.stringify(fontes.map((f) => [f.rotulo, f.texto])))
    .digest("hex");

/**
 * R4-3-005: registro, arquivos e ações da reunião. Toda entrada passa por
 * `MeetingsService.findById`, que aplica perfil e carteira (404 fora deles).
 */
@Injectable()
export class MeetingRecordService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private async dados(tenantContext: TenantContext, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const reuniao = await trx
        .selectFrom("meetings")
        .select([
          "situation",
          "outcome",
          "notes_text as notesText",
          "transcript_text as transcript",
          "suggestions",
          "updated_at as updatedAt",
        ])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      const arquivos = await trx
        .selectFrom("documents")
        .select([
          "id",
          "file_name as fileName",
          "status",
          "scan_verdict as scanVerdict",
          "error_message as note",
          "created_at as createdAt",
        ])
        .where("meeting_id", "=", id)
        .where("archived_at", "is", null)
        .orderBy("created_at", "asc")
        .execute();
      const lidos = arquivos.filter((a) => a.status === "processado" && a.scanVerdict === "clean");
      const trechos = lidos.length
        ? await trx
            .selectFrom("document_chunks")
            .select(["document_id as documentId", "text"])
            .where(
              "document_id",
              "in",
              lidos.map((a) => a.id),
            )
            .orderBy("chunk_index", "asc")
            .execute()
        : [];
      const fontes: FonteDeTexto[] = [
        { rotulo: "Texto da reunião", texto: reuniao.notesText ?? "" },
        ...lidos.map((a) => ({
          rotulo: `Arquivo ${a.fileName}`,
          texto: trechos
            .filter((t) => t.documentId === a.id)
            .map((t) => t.text)
            .join("\n"),
        })),
        { rotulo: "Transcrição da gravação", texto: reuniao.transcript ?? "" },
      ].filter((f) => f.texto.trim());
      return { reuniao, arquivos, fontes };
    });
  }

  async get(tenantContext: TenantContext, viewerEmail: string, id: string) {
    await this.meetings.findById(tenantContext, viewerEmail, id);
    const { reuniao, arquivos, fontes } = await this.dados(tenantContext, id);
    const analise = reuniao.suggestions as AnaliseGuardada | null;
    const tarefas = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("tasks")
        .leftJoin("users", "users.id", "tasks.assignee_user_id")
        .select([
          "tasks.id",
          "tasks.title",
          "tasks.status",
          "tasks.due_at as dueAt",
          "users.name as assigneeName",
          "tasks.meeting_action_key as suggestionId",
        ])
        .where("tasks.meeting_id", "=", id)
        .where("tasks.archived_at", "is", null)
        .orderBy("tasks.created_at", "asc")
        .execute(),
    );
    return {
      situation: reuniao.situation,
      outcome: reuniao.outcome ?? "",
      notesText: reuniao.notesText ?? "",
      updatedAt: reuniao.updatedAt,
      files: arquivos,
      hasText: fontes.length > 0,
      analysis: analise
        ? {
            generatedAt: analise.geradaEm,
            stale: analise.fontes !== assinatura(fontes),
            items: analise.itens,
          }
        : null,
      tasks: tarefas,
    };
  }

  private async exigirAtiva(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const meeting = await this.meetings.findById(tenantContext, viewerEmail, id);
    if (meeting.archivedAt) {
      throw new ConflictException("reunião arquivada não é editada — desarquive antes");
    }
    return meeting;
  }

  /** Salva sem IA. */
  async save(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: SaveMeetingRecordDto,
  ) {
    await this.exigirAtiva(tenantContext, viewerEmail, id);
    await withTenant(this.db, tenantContext, async (trx) => {
      const atual = await trx
        .selectFrom("meetings")
        .select("updated_at as updatedAt")
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      assertSemConflitoDeEdicao(atual.updatedAt, dto.expectedUpdatedAt);
      const mudancas = {
        ...(dto.situation !== undefined ? { situation: dto.situation } : {}),
        ...(dto.outcome !== undefined ? { outcome: dto.outcome.trim() || null } : {}),
        ...(dto.notesText !== undefined ? { notes_text: dto.notesText.trim() || null } : {}),
      };
      if (Object.keys(mudancas).length > 0) {
        await trx.updateTable("meetings").set(mudancas).where("id", "=", id).execute();
      }
    });
    return this.get(tenantContext, viewerEmail, id);
  }

  async attach(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    files: { fileName: string; declaredMimeType: string; data: Buffer }[],
  ) {
    const meeting = await this.exigirAtiva(tenantContext, viewerEmail, id);
    for (const file of files) {
      await this.documents.upload(tenantContext, viewerEmail, {
        ...file,
        companyId: meeting.companyId ?? undefined,
        opportunityId: meeting.opportunityId ?? undefined,
        meetingId: id,
      });
    }
    return this.get(tenantContext, viewerEmail, id);
  }

  async downloadUrl(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    documentId: string,
  ) {
    await this.meetings.findById(tenantContext, viewerEmail, id);
    const { arquivos } = await this.dados(tenantContext, id);
    if (!arquivos.some((a) => a.id === documentId)) {
      throw new NotFoundException("arquivo não encontrado nesta reunião");
    }
    return this.documents.getDownloadUrl(tenantContext, viewerEmail, documentId);
  }

  /** Única chamada de IA daqui: a pessoa pede, o CMSaaS atende, nada vira tarefa sozinho. */
  async analyze(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const meeting = await this.exigirAtiva(tenantContext, viewerEmail, id);
    const { fontes } = await this.dados(tenantContext, id);
    if (fontes.length === 0) {
      throw new BadRequestException(
        "não há texto para analisar: salve o texto da reunião ou anexe um arquivo e aguarde a leitura",
      );
    }
    if (fontes.reduce((soma, f) => soma + f.texto.length, 0) > MAX_TEXTO_PARA_IA) {
      throw new BadRequestException("o texto da reunião passa do limite para uma análise");
    }
    const { apiKey } = await resolveCmsaasApiKey(this.db);
    const baseUrl = this.config.get<string>("CMSAAS_BASE_URL");
    if (!apiKey || !baseUrl) {
      throw new BadGatewayException(
        "a IA está indisponível: a chave da instalação no CMSaaS não está configurada",
      );
    }
    const resultado = await gerarTextoViaGateway(
      {
        baseUrl,
        apiKey,
        natureza: "sincrono",
        reservarSaldo: reservadorDeSaldoDeIa(this.db, tenantContext.organizationId, {
          operacao: `acoes-reuniao:${id}`,
        }),
      },
      { taskType: TAREFA_DE_IA, prompt: promptDeAcoes(meeting.title, fontes), json: true },
      { agentKey: TAREFA_DE_IA, triggerType: "user" },
    );
    if (!resultado.ok) throw new BadGatewayException(resultado.motivo);

    let resposta: unknown;
    try {
      resposta = JSON.parse(resultado.dados.text);
    } catch {
      resposta = null;
    }

    await withTenant(this.db, tenantContext, async (trx) => {
      // A chamada foi cobrada: o registro do custo vale mesmo com resposta ilegível.
      await trx
        .insertInto("ai_runs")
        .values({
          id: randomUUID(),
          organization_id: tenantContext.organizationId,
          agent_key: TAREFA_DE_IA,
          trigger_type: "manual",
          mode: "real",
          target_type: "meeting",
          target_id: id,
          status: resposta ? "concluido" : "falha",
          cost_usd: String(resultado.custoCobradoUsd),
          pricing_source: "proxy",
          origin: "proxy",
          finished_at: new Date().toISOString(),
        })
        .execute();
      if (!resposta) return;
      const usuarios = await trx
        .selectFrom("users")
        .select(["id", "name"])
        .where("deactivated_at", "is", null)
        .execute();
      const analise: AnaliseGuardada = {
        geradaEm: new Date().toISOString(),
        fontes: assinatura(fontes),
        itens: montarSugestoes(resposta, fontes, usuarios, new Date(meeting.scheduledAt)),
      };
      await trx
        .updateTable("meetings")
        .set({ suggestions: JSON.stringify(analise) })
        .where("id", "=", id)
        .execute();
    });
    if (!resposta) {
      throw new BadGatewayException("a resposta da IA veio ilegível; nada foi alterado");
    }
    return this.get(tenantContext, viewerEmail, id);
  }

  /** A pessoa escolheu: só ação nossa vira tarefa, e a mesma ação não vira duas. */
  async confirm(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: ConfirmMeetingActionsDto,
  ) {
    const meeting = await this.exigirAtiva(tenantContext, viewerEmail, id);
    const { reuniao } = await this.dados(tenantContext, id);
    const itens = (reuniao.suggestions as AnaliseGuardada | null)?.itens ?? [];
    const escolhidos = dto.items.map((escolha) => {
      const sugestao = itens.find((i) => i.id === escolha.suggestionId);
      if (!sugestao) {
        throw new BadRequestException("a análise mudou: recarregue a reunião e escolha de novo");
      }
      if (sugestao.tipo !== "nossa") {
        throw new BadRequestException("promessa do cliente ou ação já cumprida não vira tarefa");
      }
      return { escolha, sugestao };
    });
    for (const { escolha, sugestao } of escolhidos) {
      const existentes = await withTenant(this.db, tenantContext, (trx) =>
        trx.selectFrom("tasks").select("title").where("meeting_id", "=", id).execute(),
      );
      if (existentes.some((t) => normalizar(t.title) === normalizar(escolha.title))) continue;
      await this.tasks.create(
        tenantContext,
        viewerEmail,
        {
          title: escolha.title.trim(),
          description: `Reunião "${meeting.title}" · ${sugestao.fonte}: “${sugestao.trecho}”`,
          assigneeUserId: escolha.assigneeUserId,
          dueAt: escolha.dueAt,
          companyId: meeting.companyId ?? undefined,
          opportunityId: meeting.opportunityId ?? undefined,
          origin: "reuniao",
        },
        undefined,
        { id, key: sugestao.id },
      );
    }
    return this.get(tenantContext, viewerEmail, id);
  }
}
