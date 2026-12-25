import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Kysely } from "kysely";
import type { Database, TenantContext } from "db";
import { montarPlanoDeAtualizacao, refComparavel, type PlanoDeAtualizacao } from "update-plan";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CmcrmTokenClaims } from "../auth/token-claims.js";
import { temPapelDeOperador } from "../permissions/platform-operator.guard.js";
import { SubscriptionService } from "./subscription.service.js";
import { ehVersaoNova } from "./versao-nova.js";

/**
 * Fase 5 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, itens 2 a 5 (ADR 0013 §2.8) —
 * **Administração → Atualizações**.
 *
 * ## A latência é parte da tela, não um detalhe de implementação (item 5, S4c)
 *
 * O heartbeat roda a cada 1800 segundos. Tudo o que esta tela sabe sobre a versão nova veio da
 * última resposta dele, e pode ter até meia hora. O plano da fase é explícito: *"ou o intervalo
 * cai, ou a tela diz que 'agora' leva até 30 minutos — nunca um botão que demora meia hora em
 * silêncio"*.
 *
 * As duas coisas foram feitas, e são complementares:
 *
 * 1. A tela recebe `conferidoHaSegundos` e `intervaloDoHeartbeatSegundos` e mostra a idade do
 *    dado ao lado dele, em vez de apresentá-lo como se fosse de agora.
 * 2. **"Atualizar agora" força um heartbeat ANTES de agir** (`forceHeartbeat`, que roda no worker
 *    e volta síncrono). Não é enfeite: sem isso a ação decidiria sobre uma release que pode ter
 *    sido retratada há vinte minutos. Com isso, "agora" é agora de verdade — e é o mesmo desenho
 *    que a Fase 3 usou para `force_log_collection` (reenviar na mesma rodada em vez de esperar o
 *    ciclo seguinte).
 *
 * ## O que esta fase NÃO faz, e diz que não faz
 *
 * Nada aqui aplica atualização. Não existe servidor de produção do CMCRM (D5): `cmcrm-dev-01` é
 * desenvolvimento. O que a ação faz é registrar a solicitação com o **plano por peça** (D7)
 * derivado do diff git real, e devolver esse plano para a tela mostrar. O desfecho gravado é
 * `nao_aplicado`, com o motivo por extenso — e a tela o exibe em vez de esconder atrás de um
 * "sucesso" que não aconteceu.
 */

export interface ReleaseOferecidaDto {
  id: string;
  versao: string;
  canal: string | null;
  codeRef: string | null;
  publicadaEm: string | null;
  notasMd: string | null;
}

export interface AgendamentoDto {
  releaseId: string | null;
  versao: string | null;
  codeRef: string | null;
  paraQuando: string;
  agendadoPor: string | null;
  agendadoEm: string | null;
  /** Já passou da hora e ainda não foi disparado — a tela precisa explicar a espera. */
  vencido: boolean;
}

export interface HistoricoDeAtualizacaoDto {
  id: string;
  origem: string;
  releaseVersion: string | null;
  codeRef: string | null;
  versaoAnterior: string | null;
  solicitadoPor: string | null;
  solicitadoEm: string;
  concluidoEm: string | null;
  desfecho: string;
  desfecheDetalhe: string | null;
  plano: PlanoDeAtualizacao | null;
}

export type SituacaoDaVersao = "atualizada" | "desatualizada" | "desconhecida";

export interface StatusDeAtualizacaoDto {
  versaoAtual: string | null;
  versaoAtualEm: string | null;
  releaseOferecida: ReleaseOferecidaDto | null;
  situacao: SituacaoDaVersao;
  /** Quando o CMSaaS foi consultado pela última vez, e há quanto tempo isso foi. */
  conferidoEm: string | null;
  conferidoHaSegundos: number | null;
  intervaloDoHeartbeatSegundos: number;
  ultimoHeartbeatOk: boolean | null;
  ultimoHeartbeatErro: string | null;
  agendamento: AgendamentoDto | null;
  /** Falso para quem só lê: a tela desabilita a ação e diz o motivo, em vez de deixar descobrir com um 403. */
  podeAgir: boolean;
  /** O que aconteceria, peça por peça, se esta atualização fosse aplicada. Nulo quando não há release nova. */
  plano: PlanoDeAtualizacao | null;
}

export interface SolicitacaoAplicadaDto {
  registroId: string;
  desfecho: string;
  detalhe: string;
  plano: PlanoDeAtualizacao | null;
  /** O heartbeat forçado antes de agir — o que faz "agora" ser agora. */
  heartbeatForcado: { ok: boolean; httpStatus: number };
}

/**
 * INT-018 (QA E2E 08/11/2026): este número era escrito à mão aqui, divergente do que o
 * Schedule do Temporal (`ensure-heartbeat-schedule.ts`, `CMSAAS_HEARTBEAT_INTERVAL_SECONDS`)
 * de fato usa — se alguém mudasse o Schedule para o e2e e esquecesse este arquivo, a tela
 * continuaria anunciando um intervalo que não é mais real. `apps/api` e `infra/temporal` são
 * processos separados (não há import TS entre os dois pacotes), então a fonte única possível
 * é a MESMA variável de ambiente, lida nos dois lados com o mesmo default (1800s/30min).
 */
const INTERVALO_DO_HEARTBEAT_SEGUNDOS_PADRAO = 1800;

@Injectable()
export class UpdatesService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(SubscriptionService) private readonly subscription: SubscriptionService,
  ) {}

  private repoDir(): string {
    return this.config.get<string>("CMCRM_REPO_DIR") ?? "/home/sakae/projects/cmcrm";
  }

  /** Só a release que é mais nova que a imagem em execução conta como oferecida. */
  private oferecivel(codeRef: string | null, publicadaEm: Date | string | null): boolean {
    return ehVersaoNova(
      { codeRef, publicadaEm },
      {
        sha: this.config.get<string>("GIT_COMMIT_SHA"),
        construidaEm: this.config.get<string>("CMCRM_BUILD_CREATED"),
      },
    );
  }

  private aplicacaoHabilitada(): boolean {
    return this.config.get<string>("CMCRM_UPDATE_APPLY_ENABLED") === "true";
  }

  /** INT-018 — mesma variável de ambiente que `ensure-heartbeat-schedule.ts` usa para criar o Schedule real. */
  private intervaloDoHeartbeatSegundos(): number {
    const configurado = Number(this.config.get<string>("CMSAAS_HEARTBEAT_INTERVAL_SECONDS"));
    return Number.isFinite(configurado) && configurado > 0
      ? configurado
      : INTERVALO_DO_HEARTBEAT_SEGUNDOS_PADRAO;
  }

  async getStatus(claims: CmcrmTokenClaims): Promise<StatusDeAtualizacaoDto> {
    const [estado, instalacao] = await Promise.all([
      this.db
        .selectFrom("platform_update_state")
        .selectAll()
        .where("id", "=", "singleton")
        .executeTakeFirst(),
      this.db
        .selectFrom("platform_installation_status")
        .select(["last_heartbeat_at", "last_heartbeat_ok", "last_heartbeat_error"])
        .where("id", "=", "singleton")
        .executeTakeFirst(),
    ]);

    const conferidoEm = estado?.latest_release_seen_at
      ? new Date(estado.latest_release_seen_at)
      : null;
    const releaseOferecida: ReleaseOferecidaDto | null =
      estado?.latest_release_id &&
      this.oferecivel(estado.latest_release_code_ref, estado.latest_release_published_at)
        ? {
            id: estado.latest_release_id,
            versao: estado.latest_release_version ?? estado.latest_release_id,
            canal: estado.latest_release_channel,
            codeRef: estado.latest_release_code_ref,
            publicadaEm: estado.latest_release_published_at
              ? new Date(estado.latest_release_published_at).toISOString()
              : null,
            notasMd: estado.latest_release_notes_md,
          }
        : null;

    const plano = releaseOferecida?.codeRef
      ? await this.montarPlano(
          estado?.current_version ?? null,
          estado?.current_git_sha ?? null,
          releaseOferecida.codeRef,
        )
      : null;

    return {
      versaoAtual: estado?.current_version ?? null,
      versaoAtualEm: estado?.current_version_at
        ? new Date(estado.current_version_at).toISOString()
        : null,
      releaseOferecida,
      situacao: situacaoDaVersao(
        estado?.current_version ?? null,
        releaseOferecida?.codeRef ?? null,
      ),
      conferidoEm: conferidoEm?.toISOString() ?? null,
      conferidoHaSegundos: conferidoEm
        ? Math.max(0, Math.round((Date.now() - conferidoEm.getTime()) / 1000))
        : null,
      intervaloDoHeartbeatSegundos: this.intervaloDoHeartbeatSegundos(),
      ultimoHeartbeatOk: instalacao?.last_heartbeat_ok ?? null,
      ultimoHeartbeatErro: instalacao?.last_heartbeat_error ?? null,
      agendamento: agendamentoDe(estado),
      podeAgir: temPapelDeOperador(claims),
      plano,
    };
  }

  async listarHistorico(limite = 20): Promise<HistoricoDeAtualizacaoDto[]> {
    const linhas = await this.db
      .selectFrom("platform_update_history")
      .selectAll()
      .orderBy("requested_at", "desc")
      .limit(Math.min(limite, 100))
      .execute();

    return linhas.map((linha) => ({
      id: linha.id,
      origem: linha.origin,
      releaseVersion: linha.release_version,
      codeRef: linha.code_ref,
      versaoAnterior: linha.version_before,
      solicitadoPor: linha.requested_by_name,
      solicitadoEm: new Date(linha.requested_at).toISOString(),
      concluidoEm: linha.finished_at ? new Date(linha.finished_at).toISOString() : null,
      desfecho: linha.outcome,
      desfecheDetalhe: linha.outcome_detail,
      plano: (linha.plan_json as PlanoDeAtualizacao | null) ?? null,
    }));
  }

  /**
   * "Atualizar agora". Força um heartbeat ANTES de decidir — ver o cabeçalho deste arquivo.
   *
   * O heartbeat forçado pode falhar (CMSaaS fora, chave inválida): nesse caso a ação continua,
   * sobre o dado que já existia, e o resultado diz que a conferência falhou. Abortar seria pior:
   * a informação anterior pode ser suficiente, e quem decide é quem está olhando.
   */
  async aplicarAgora(
    claims: CmcrmTokenClaims,
    tenantContext: TenantContext,
  ): Promise<SolicitacaoAplicadaDto> {
    let heartbeatForcado = { ok: false, httpStatus: 0 };
    try {
      const resultado = await this.subscription.forceHeartbeat();
      heartbeatForcado = { ok: resultado.ok, httpStatus: resultado.httpStatus };
    } catch {
      // Segue com o dado que existe; o resultado devolve `ok: false` e a tela mostra isso.
    }

    const estado = await this.db
      .selectFrom("platform_update_state")
      .selectAll()
      .where("id", "=", "singleton")
      .executeTakeFirst();

    if (
      !estado?.latest_release_code_ref ||
      !this.oferecivel(estado.latest_release_code_ref, estado.latest_release_published_at)
    ) {
      throw new BadRequestException(
        "O CMSaaS não está oferecendo nenhuma versão nova para esta instalação — não há para onde atualizar.",
      );
    }

    const plano = await this.montarPlano(
      estado.current_version ?? null,
      estado.current_git_sha ?? null,
      estado.latest_release_code_ref,
    );

    const registro = await this.registrar({
      origem: "tela_local",
      releaseId: estado.latest_release_id,
      releaseVersion: estado.latest_release_version,
      codeRef: estado.latest_release_code_ref,
      versaoAnterior: estado.current_version ?? null,
      solicitanteUserId: tenantContext.actorUserId ?? null,
      solicitanteNome: nomeDoSolicitante(claims),
      plano,
      detalheExtra: heartbeatForcado.ok
        ? "O CMSaaS foi consultado no instante desta solicitação, então a versão acima é a atual — não um dado de até 30 minutos atrás."
        : "ATENÇÃO: a consulta ao CMSaaS feita no instante desta solicitação FALHOU; a versão acima é a do último heartbeat bem-sucedido e pode estar desatualizada.",
    });

    return { ...registro, heartbeatForcado };
  }

  /** "Planejar atualização". Grava a intenção; quem dispara é o heartbeat, quando a hora chega. */
  async agendar(
    claims: CmcrmTokenClaims,
    tenantContext: TenantContext,
    paraQuando: string,
  ): Promise<AgendamentoDto> {
    const quando = new Date(paraQuando);
    if (Number.isNaN(quando.getTime())) {
      throw new BadRequestException("data e hora do agendamento inválidas");
    }
    if (quando.getTime() <= Date.now()) {
      throw new BadRequestException(
        "o agendamento precisa ser no futuro — para atualizar imediatamente, use 'Atualizar agora'",
      );
    }

    const estado = await this.db
      .selectFrom("platform_update_state")
      .selectAll()
      .where("id", "=", "singleton")
      .executeTakeFirst();

    if (
      !estado?.latest_release_code_ref ||
      !this.oferecivel(estado.latest_release_code_ref, estado.latest_release_published_at)
    ) {
      throw new BadRequestException(
        "O CMSaaS não está oferecendo nenhuma versão nova para esta instalação — não há o que agendar.",
      );
    }
    if (estado.scheduled_for) {
      // Um segundo agendamento sobrescrevendo o primeiro em silêncio deixaria quem agendou
      // esperando por um horário que já não existe.
      throw new ConflictException(
        `já existe uma atualização agendada para ${new Date(estado.scheduled_for).toISOString()} — cancele-a antes de agendar outra`,
      );
    }

    await this.gravarEstado({
      scheduled_release_id: estado.latest_release_id,
      scheduled_release_version: estado.latest_release_version,
      scheduled_code_ref: estado.latest_release_code_ref,
      scheduled_for: quando.toISOString(),
      scheduled_by_user_id: tenantContext.actorUserId ?? null,
      scheduled_by_name: nomeDoSolicitante(claims),
      scheduled_at: new Date().toISOString(),
    });

    const novo = await this.db
      .selectFrom("platform_update_state")
      .selectAll()
      .where("id", "=", "singleton")
      .executeTakeFirst();
    const agendamento = agendamentoDe(novo);
    if (!agendamento) throw new BadRequestException("não foi possível gravar o agendamento");
    return agendamento;
  }

  async cancelarAgendamento(): Promise<{ cancelado: boolean }> {
    const estado = await this.db
      .selectFrom("platform_update_state")
      .select("scheduled_for")
      .where("id", "=", "singleton")
      .executeTakeFirst();
    if (!estado?.scheduled_for) return { cancelado: false };

    await this.gravarEstado({
      scheduled_release_id: null,
      scheduled_release_version: null,
      scheduled_code_ref: null,
      scheduled_for: null,
      scheduled_by_user_id: null,
      scheduled_by_name: null,
      scheduled_at: null,
    });
    return { cancelado: true };
  }

  private async montarPlano(
    versaoAtual: string | null,
    gitSha: string | null,
    codeRefAlvo: string,
  ): Promise<PlanoDeAtualizacao | null> {
    const refAtual = refComparavel(versaoAtual, gitSha);
    if (!refAtual) return null;
    try {
      return await montarPlanoDeAtualizacao({
        repoDir: this.repoDir(),
        refAtual,
        refAlvo: codeRefAlvo,
        aplicacaoHabilitada: this.aplicacaoHabilitada(),
      });
    } catch {
      // Um plano que não pôde ser calculado vira `null`, e a tela diz que não conseguiu calculá-lo
      // — nunca um plano vazio, que pareceria dizer "nada muda".
      return null;
    }
  }

  private async registrar(entrada: {
    origem: string;
    releaseId: string | null;
    releaseVersion: string | null;
    codeRef: string;
    versaoAnterior: string | null;
    solicitanteUserId: string | null;
    solicitanteNome: string | null;
    plano: PlanoDeAtualizacao | null;
    detalheExtra: string;
  }): Promise<{
    registroId: string;
    desfecho: string;
    detalhe: string;
    plano: PlanoDeAtualizacao | null;
  }> {
    const habilitada = this.aplicacaoHabilitada();
    const versaoEntreParenteses = entrada.releaseVersion ? ` (${entrada.releaseVersion})` : "";
    const detalhe = [
      habilitada
        ? "Solicitação aceita."
        : "Solicitação registrada, mas a atualização NÃO foi aplicada: não existe servidor de produção do CMCRM (decisão D5 do plano de integração) e esta instalação não tem executor de aplicação habilitado.",
      `Alvo: ${entrada.codeRef}${versaoEntreParenteses}. Versão em execução: ${entrada.versaoAnterior ?? "desconhecida"}.`,
      entrada.plano
        ? `Plano por peça calculado a partir do diff real: ${entrada.plano.arquivosAlterados} arquivo(s), ${entrada.plano.migrationsNovas.length} migration(s) nova(s), rotinas automáticas ${entrada.plano.tocaTemporal ? "MUDAM" : "não mudam"}.`
        : "Não foi possível calcular o plano por peça a partir do repositório.",
      entrada.detalheExtra,
    ].join(" ");

    const id = randomUUID();
    await this.db
      .insertInto("platform_update_history")
      .values({
        id,
        origin: entrada.origem,
        release_id: entrada.releaseId,
        release_version: entrada.releaseVersion,
        code_ref: entrada.codeRef,
        version_before: entrada.versaoAnterior,
        requested_by_user_id: entrada.solicitanteUserId,
        requested_by_name: entrada.solicitanteNome,
        finished_at: new Date().toISOString(),
        outcome: habilitada ? "aplicado" : "nao_aplicado",
        outcome_detail: detalhe,
        plan_json: entrada.plano ? JSON.stringify(entrada.plano) : null,
      })
      .execute();

    return {
      registroId: id,
      desfecho: habilitada ? "aplicado" : "nao_aplicado",
      detalhe,
      plano: entrada.plano,
    };
  }

  /** Select-then-write explícito, nunca upsert bruto — disciplina do projeto (ver migration 0014). */
  private async gravarEstado(patch: Record<string, unknown>): Promise<void> {
    const valores = { ...patch, updated_at: new Date().toISOString() };
    const existente = await this.db
      .selectFrom("platform_update_state")
      .select("id")
      .where("id", "=", "singleton")
      .executeTakeFirst();
    if (existente) {
      await this.db
        .updateTable("platform_update_state")
        .set(valores)
        .where("id", "=", "singleton")
        .execute();
    } else {
      await this.db
        .insertInto("platform_update_state")
        .values({ id: "singleton", ...valores })
        .execute();
    }
  }
}

/**
 * A mesma heurística que o CMSaaS usa (`computeUpdateStatus`), de propósito: os dois lados
 * precisam concordar sobre o que é estar atualizado, e duas regras diferentes para o mesmo par de
 * valores dariam telas que se contradizem. `git describe` produz sempre a forma longa
 * (`v0.4.0-0-gabc1234`), então comparar por igualdade com o `code_ref` (uma tag nua) nunca casaria.
 */
export function situacaoDaVersao(
  versaoAtual: string | null,
  codeRef: string | null,
): SituacaoDaVersao {
  if (!versaoAtual || !codeRef) return "desconhecida";
  return versaoAtual.startsWith(`${codeRef}-`) || versaoAtual === codeRef
    ? "atualizada"
    : "desatualizada";
}

function agendamentoDe(
  estado:
    | {
        scheduled_for?: Date | null;
        scheduled_release_id?: string | null;
        scheduled_release_version?: string | null;
        scheduled_code_ref?: string | null;
        scheduled_by_name?: string | null;
        scheduled_at?: Date | null;
      }
    | undefined,
): AgendamentoDto | null {
  if (!estado?.scheduled_for) return null;
  const quando = new Date(estado.scheduled_for);
  return {
    releaseId: estado.scheduled_release_id ?? null,
    versao: estado.scheduled_release_version ?? null,
    codeRef: estado.scheduled_code_ref ?? null,
    paraQuando: quando.toISOString(),
    agendadoPor: estado.scheduled_by_name ?? null,
    agendadoEm: estado.scheduled_at ? new Date(estado.scheduled_at).toISOString() : null,
    vencido: quando.getTime() <= Date.now(),
  };
}

/**
 * Nome legível de quem pediu — mesma direção de D12 (Fase 4), e pelo mesmo motivo: um histórico de
 * atualização que registra só um UUID não responde "quem mandou trocar a versão" para ninguém.
 */
function nomeDoSolicitante(claims: CmcrmTokenClaims): string | null {
  const nome = typeof claims.name === "string" ? claims.name : null;
  return nome ?? claims.email ?? claims.preferred_username ?? null;
}
