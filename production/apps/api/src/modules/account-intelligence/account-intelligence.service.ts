import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { ACCOUNT_AI_UNAVAILABLE, seesWholeAccount } from "../permissions/account-visibility.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { ABANDONED_JOB_WINDOW_MS } from "../jobs/jobs.service.js";
import { AccountIntelligenceTemporalClientService } from "./account-intelligence-temporal-client.service.js";
import { autoAnalysesInWindow } from "./auto-analysis-limit.js";
import { AccountFactsService, type AccountFacts } from "./account-facts.service.js";

const AGENT_KEY = "inteligencia-conta";

/**
 * Achado real de revisão de segurança (Fase 16 do doc 12, MÉDIO): nem o botão manual nem o
 * gatilho automático (`is_strategic` false→true) tinham controle de taxa/custo — um usuário
 * autorizado podia espancar o botão e consumir o orçamento mensal de IA da organização
 * inteira sem limite. Cooldown real por EMPRESA (o recurso caro é a empresa sendo
 * reconsultada), cobrindo os dois gatilhos.
 */
const COOLDOWN_MS = 10 * 60 * 1000;

/** Idade máxima do cache antes de ser declarado velho (§2 Fase 6: "idade > 7 dias"). */
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface AccountIntelligenceCompanyRef {
  id: string;
  taxId: string | null;
  domain: string | null;
  name: string;
}

export type CacheStaleReason = "nunca_gerado" | "evento_novo" | "idade" | null;

/**
 * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — SOW comparável entre contas exige uma
 * coluna materializada (`account_intelligence_snapshots.sow_percent`, migration 0093), gravada
 * aqui no MESMO ponto/transação que `sections`. Regra: o agente `inteligencia-conta`
 * (`submit_account_analysis`) zera os QUATRO campos numéricos de `sowEstimate` quando não há
 * base real ("sem base, zeros e o porquê no rationale" — `agent-runtime.ts`); um SOW real de
 * 0% só zera `percent`, nunca os quatro juntos. Por isso: `null` ("sem estimativa") só quando
 * os quatro são zero simultaneamente; senão, o `percent` real. Limite conhecido (a mesma
 * ambiguidade já existe no contrato do agente) documentado em `/tmp/obra-f2/C4-analise.md`.
 */
export function deriveSowPercent(output: Record<string, unknown>): number | null {
  const sow = output.sowEstimate as
    | { percent?: unknown; potentialAnnual?: unknown; currentAnnual?: unknown; gap?: unknown }
    | undefined;
  if (!sow) return null;
  const percent = Number(sow.percent ?? 0);
  const potentialAnnual = Number(sow.potentialAnnual ?? 0);
  const currentAnnual = Number(sow.currentAnnual ?? 0);
  const gap = Number(sow.gap ?? 0);
  const semBase = percent === 0 && potentialAnnual === 0 && currentAnnual === 0 && gap === 0;
  return semBase ? null : percent;
}

/**
 * Obra F2 C4 — diferente de `deriveSowPercent`: o schema do agente para `purchasingPower.level`
 * é uma classificação obrigatória e categórica, SEM sentinela equivalente de "sem dado" (o
 * único campo do contrato com um valor explícito de ausência é `conversation.sentiment` =
 * `'sem_dado'`, que `purchasingPower` não tem). Inferir "sem base" a partir de texto livre de
 * `rationale`/`basedOn` seria menos confiável que aceitar a classificação real do modelo — por
 * isso este valor só é `null` quando NÃO há análise nenhuma (chamador passa `output` vazio).
 */
export function derivePurchasingPowerLevel(output: Record<string, unknown>): string | null {
  const purchasingPower = output.purchasingPower as { level?: unknown } | undefined;
  const level = purchasingPower?.level;
  return typeof level === "string" ? level : null;
}

export interface AccountIntelligencePanelDto {
  facts: AccountFacts;
  /** Preenchido quando a pessoa não recebe o texto da IA; a tela mostra esta frase. */
  aiUnavailableReason: string | null;
  generated: {
    sections: unknown;
    evidence: string | null;
    confidence: number | null;
    generatedAt: string;
    model: string | null;
    costUsd: number;
  } | null;
  cache: {
    isStale: boolean;
    staleReason: CacheStaleReason;
    /** Explicação em português exibida na tela — nunca um código cru. */
    staleLabel: string | null;
    ageHours: number | null;
  };
  /** Execução em andamento (ou a última que falhou), para o painel fazer polling honesto. */
  run: {
    id: string;
    status: string;
    errorMessage: string | null;
    createdAt: string;
  } | null;
}

/**
 * Dona real da orquestração de inteligência de conta (doc 12 §3 Fase 16, reescrita na Fase 6 do
 * doc 14). Continua NÃO consultando `companies` diretamente para escrita (dono é
 * `CompaniesModule`): recebe os dados da empresa já validados pelo chamador.
 *
 * **O que a Fase 6 mudou, e por quê:**
 *
 * 1. **Abrir a conta passou a custar zero.** Antes, o painel lia a última execução de
 *    `ai_runs`; agora lê `account_intelligence_snapshots` (cache real) + os fatos
 *    determinísticos recalculados no banco. Nenhuma chamada a provedor acontece ao abrir —
 *    isso é o critério de aceite literal do §2 ("abrir uma conta duas vezes não gera custo na
 *    segunda").
 * 2. **O cache sabe dizer que está velho, e por quê** — evento novo (watermark andou), idade
 *    (>7 dias) ou nunca gerado. E **não regenera sozinho**: D16 manda a IA sugerir e o usuário
 *    confirmar, e regenerar custa dinheiro real.
 * 3. **UMA chamada estruturada** entrega todas as seções de raciocínio; os números vão prontos
 *    no prompt, calculados no Postgres.
 */
@Injectable()
export class AccountIntelligenceService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(AccountFactsService) private readonly facts: AccountFactsService,
    @Inject(AccountIntelligenceTemporalClientService)
    private readonly temporalClient: AccountIntelligenceTemporalClientService,
  ) {}

  private async resolveActorId(
    tenantContext: TenantContext,
    email: string,
  ): Promise<string | null> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", email)
        .executeTakeFirst();
      return user?.id ?? null;
    });
  }

  /** Texto, execuções e geração nova: só para quem enxerga todas as oportunidades da conta. */
  async assertSeesWholeAccount(
    tenantContext: TenantContext,
    viewerEmail: string,
    companyId: string,
  ): Promise<void> {
    const whole = await withTenant(this.db, tenantContext, (trx) =>
      seesWholeAccount(trx, viewerEmail, companyId),
    );
    if (!whole) throw new ForbiddenException(ACCOUNT_AI_UNAVAILABLE);
  }

  /**
   * Painel completo da aba Inteligência — **leitura pura, custo zero**.
   *
   * Ordem importa: o digest é montado com o marco da visita ANTERIOR e só depois a visita é
   * registrada. Inverter as duas linhas faria "o que mudou desde sua última visita" responder
   * sempre "nada".
   */
  async getPanel(
    tenantContext: TenantContext,
    viewerEmail: string,
    companyId: string,
  ): Promise<AccountIntelligencePanelDto> {
    const viewerUserId = await this.resolveActorId(tenantContext, viewerEmail);
    /**
     * **Achado MÉDIO da revisão desta fase (M3)**: custo e modelo da execução são dado de
     * governança de IA (`ai.governance` no catálogo de capacidades diz, com estas palavras,
     * "ver o trace de execução e o custo"), e o painel os entregava a qualquer autenticado.
     */
    const canSeeAiCost = await this.viewerHasAiGovernance(tenantContext, viewerEmail);
    const facts = await this.facts.collect(
      tenantContext,
      companyId,
      viewerUserId,
      new Date(),
      viewerEmail,
    );
    if (viewerUserId) await this.facts.touchVisit(tenantContext, companyId, viewerUserId);

    const whole = await withTenant(this.db, tenantContext, (trx) =>
      seesWholeAccount(trx, viewerEmail, companyId),
    );
    if (!whole) {
      return {
        // O relógio de eventos cobre a conta inteira: não sai para quem não a vê inteira.
        facts: { ...facts, watermarkAt: null },
        aiUnavailableReason: ACCOUNT_AI_UNAVAILABLE,
        generated: null,
        cache: { isStale: false, staleReason: null, staleLabel: null, ageHours: null },
        run: null,
      };
    }

    const snapshot = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("account_intelligence_snapshots")
        .select([
          "sections",
          "evidence",
          "confidence",
          "model",
          "cost_usd as costUsd",
          "generated_at as generatedAt",
          "watermark_at as watermarkAt",
        ])
        .where("company_id", "=", companyId)
        .executeTakeFirst(),
    );

    const latestRun = await this.getLatest(tenantContext, companyId);
    const run = latestRun
      ? {
          id: latestRun.id,
          status: this.projectRunStatus(latestRun),
          errorMessage: latestRun.errorMessage ?? null,
          createdAt: new Date(latestRun.createdAt).toISOString(),
        }
      : null;

    if (!snapshot) {
      return {
        facts,
        aiUnavailableReason: null,
        generated: null,
        cache: {
          isStale: true,
          staleReason: "nunca_gerado",
          staleLabel: "A análise de IA desta conta ainda não foi gerada.",
          ageHours: null,
        },
        run,
      };
    }

    const generatedAt = new Date(snapshot.generatedAt);
    const ageMs = Date.now() - generatedAt.getTime();
    const watermarkMoved =
      facts.watermarkAt !== null &&
      snapshot.watermarkAt !== null &&
      new Date(facts.watermarkAt) > new Date(snapshot.watermarkAt);

    let staleReason: CacheStaleReason = null;
    let staleLabel: string | null = null;
    if (watermarkMoved) {
      staleReason = "evento_novo";
      staleLabel =
        "Aconteceu algo novo nesta conta depois da última análise (comunicação, mudança de etapa, contato ou documento).";
    } else if (ageMs > CACHE_MAX_AGE_MS) {
      staleReason = "idade";
      staleLabel = `A análise foi gerada há ${Math.floor(ageMs / (24 * 60 * 60 * 1000))} dias.`;
    }

    return {
      facts,
      aiUnavailableReason: null,
      generated: {
        sections: snapshot.sections,
        evidence: snapshot.evidence,
        confidence: snapshot.confidence === null ? null : Number(snapshot.confidence),
        generatedAt: generatedAt.toISOString(),
        model: canSeeAiCost ? snapshot.model : null,
        costUsd: canSeeAiCost ? Number(snapshot.costUsd ?? 0) : 0,
      },
      cache: {
        isStale: staleReason !== null,
        staleReason,
        staleLabel,
        ageHours: Math.floor(ageMs / (60 * 60 * 1000)),
      },
      run,
    };
  }

  /**
   * Visibilidade de governança de IA (achado M3, Fase 6 do doc 14) — `public` desde a obra F2
   * C4: `CompaniesService.list()` precisa do MESMO critério para decidir se devolve `model` da
   * análise na lista (mesma informação sensível que `getPanel` já esconde de quem não tem
   * `ai.governance`). Nenhuma regra nova — reuso do critério existente.
   */
  async viewerHasAiGovernance(tenantContext: TenantContext, viewerEmail: string): Promise<boolean> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "permission_profiles.capabilities as capabilities"])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();
      if (!viewer) return false;
      if (viewer.role === "org_admin") return true;
      const capabilities = Array.isArray(viewer.capabilities)
        ? (viewer.capabilities as string[])
        : [];
      return capabilities.includes("ai.governance");
    });
  }

  /**
   * CRM-Q3 (b): teto de análises AUTOMÁTICAS por usuário em 24h, definido pelo Administrador
   * (`organizations.ai_auto_analysis_per_user_daily`, padrão 20). Só o gatilho automático passa
   * por aqui; o botão manual é ato consciente do usuário e segue só com a pausa por empresa.
   */
  private async assertAutoLimit(
    tenantContext: TenantContext,
    actorId: string | null,
  ): Promise<void> {
    // Sem usuário identificado não há de quem contar o limite: a análise automática não roda
    // (falha fechada), e o botão manual segue disponível.
    if (!actorId) {
      throw new HttpException(
        "análise automática de IA exige um usuário identificado",
        HttpStatus.FORBIDDEN,
      );
    }
    const { limite, usadas } = await withTenant(this.db, tenantContext, async (trx) => {
      const org = await trx
        .selectFrom("organizations")
        .select("ai_auto_analysis_per_user_daily as limite")
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
      return {
        limite: org.limite,
        usadas: await autoAnalysesInWindow(trx, actorId, AGENT_KEY),
      };
    });
    if (usadas >= limite) {
      throw new HttpException(
        `limite de análises automáticas de IA por usuário atingido (${limite} em 24 horas; configurável em Administração > Consumo de IA) — use o botão de análise da empresa para gerar esta análise`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Dispara a geração — **a única operação desta aba que custa dinheiro**. Uma chamada
   * estruturada, com os fatos determinísticos já prontos no prompt.
   */
  async enrich(
    tenantContext: TenantContext,
    viewerEmail: string,
    company: AccountIntelligenceCompanyRef,
    triggerType: "manual" | "automatico" = "manual",
  ) {
    // O gatilho automático alimenta o cache da conta; quem não a vê inteira continua sem lê-lo.
    if (triggerType === "manual") {
      await this.assertSeesWholeAccount(tenantContext, viewerEmail, company.id);
    }
    const latest = await this.getLatest(tenantContext, company.id);
    if (latest && Date.now() - new Date(latest.createdAt).getTime() < COOLDOWN_MS) {
      throw new HttpException(
        "esta empresa já teve um enriquecimento de inteligência de conta iniciado há menos de 10 minutos — aguarde antes de tentar novamente (controle real de custo: orçamento de IA)",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const actorId = await this.resolveActorId(tenantContext, viewerEmail);
    if (triggerType === "automatico") await this.assertAutoLimit(tenantContext, actorId);
    const facts = await this.facts.collect(tenantContext, company.id, actorId);

    const run = await this.aiRuns.create(tenantContext, {
      agentKey: AGENT_KEY,
      triggerType,
      mode: "real",
      targetType: "company",
      targetId: company.id,
      inputSnapshot: {
        companyId: company.id,
        watermarkAt: facts.watermarkAt,
        healthScore: facts.health.score,
      },
      createdByUserId: actorId,
    });

    try {
      await this.temporalClient.startRun({
        runId: run.id,
        organizationId: tenantContext.organizationId,
        agentKey: AGENT_KEY,
        targetType: "company",
        targetId: company.id,
        mode: "real",
        requestedByUserEmail: viewerEmail,
        prompt: buildFactsPrompt(company.name, facts),
      });
    } catch (err) {
      await this.aiRuns.complete(tenantContext, run.id, {
        status: "falha",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw new HttpException(
        `não foi possível iniciar a análise da conta agora; tente de novo em instantes`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return {
      runId: run.id,
    };
  }

  /**
   * Pergunta pontual com escopo travado na conta (§2, grupo "conversa e comparação"). Mesmo
   * agente, terminal diferente (`submit_account_answer`) — o escopo é garantido pelas
   * ferramentas dele, que só leem a empresa alvo.
   */
  async ask(
    tenantContext: TenantContext,
    viewerEmail: string,
    company: AccountIntelligenceCompanyRef,
    question: string,
  ) {
    await this.assertSeesWholeAccount(tenantContext, viewerEmail, company.id);
    const actorId = await this.resolveActorId(tenantContext, viewerEmail);
    const facts = await this.facts.collect(tenantContext, company.id, actorId);
    const run = await this.aiRuns.create(tenantContext, {
      agentKey: AGENT_KEY,
      triggerType: "manual",
      mode: "real",
      targetType: "company",
      targetId: company.id,
      /**
       * `kind: "answer"` — achado ALTO da revisão (A4): as execuções de Q&A usavam o mesmo
       * `agentKey`/`targetType`/`targetId` da geração, então viravam "a última execução" lida
       * por `getLatest()` e **envenenavam o cooldown do botão legítimo**: quem perguntasse a
       * cada 9 minutos bloqueava a geração da conta para sempre (provado ao vivo: três
       * `generate` seguidos responderam 429). A marca separa os dois caminhos.
       */
      inputSnapshot: { companyId: company.id, question, kind: "answer" },
      createdByUserId: actorId,
    });
    try {
      await this.temporalClient.startRun({
        runId: run.id,
        organizationId: tenantContext.organizationId,
        agentKey: AGENT_KEY,
        targetType: "company",
        targetId: company.id,
        mode: "real",
        requestedByUserEmail: viewerEmail,
        prompt: `${buildFactsPrompt(company.name, facts)}\n\nPERGUNTA DO USUÁRIO (responda com \`submit_account_answer\`, não com a análise completa): "${question.trim()}"`,
      });
    } catch (err) {
      await this.aiRuns.complete(tenantContext, run.id, {
        status: "falha",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw new HttpException(
        `não foi possível iniciar a pergunta sobre a conta agora; tente de novo em instantes`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { runId: run.id };
  }

  /**
   * Consolida uma execução concluída no cache. Idempotente por `(organization, company)` —
   * chamada pelo polling do painel, então dois polls simultâneos não podem gravar duas vezes
   * com conteúdo diferente (o `on conflict` sobrescreve com o MESMO run).
   *
   * ⚠ Só consolida execução de ANÁLISE (`kind !== "answer"`): a resposta pontual do Q&A não
   * substitui o painel inteiro.
   */
  async consolidateRun(tenantContext: TenantContext, companyId: string, runId: string) {
    const run = await this.aiRuns.findById(tenantContext, runId);
    // Piloto cloudflare (15/12/2026): o run tem de ser DESTA empresa. Sem isto, quem enxerga a
    // empresa A consolidava (e lia) a análise de qualquer outra execução da organização.
    if (run.targetType !== "company" || run.targetId !== companyId) {
      throw new NotFoundException("execução de agente não encontrada");
    }
    const status = this.projectRunStatus(run);
    if (status !== "concluido") return { consolidated: false as const, run: { ...run, status } };
    const output = (run.output ?? {}) as Record<string, unknown>;
    if (output.kind === "answer") return { consolidated: false as const, run };
    if (typeof output.executiveSummary !== "string") return { consolidated: false as const, run };

    const facts = await this.facts.collect(tenantContext, companyId, null);
    // Obra F2 C4 (migration 0093) — materializado no MESMO ponto/transação que `sections`,
    // sem trigger/job separado. Ver `deriveSowPercent`/`derivePurchasingPowerLevel` acima.
    const sowPercent = deriveSowPercent(output);
    const purchasingPowerLevel = derivePurchasingPowerLevel(output);
    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("account_intelligence_snapshots")
        .values({
          organization_id: tenantContext.organizationId,
          company_id: companyId,
          ai_run_id: run.id,
          sections: JSON.stringify(output),
          evidence: run.evidence ?? null,
          confidence: run.confidence === null ? null : String(run.confidence),
          model: run.model ?? null,
          cost_usd: String(run.costUsd ?? 0),
          generated_at: new Date().toISOString(),
          watermark_at: facts.watermarkAt,
          generated_by_user_id: run.createdByUserId ?? null,
          sow_percent: sowPercent === null ? null : String(sowPercent),
          purchasing_power_level: purchasingPowerLevel,
        })
        .onConflict((oc) =>
          oc.columns(["organization_id", "company_id"]).doUpdateSet({
            ai_run_id: run.id,
            sections: JSON.stringify(output),
            evidence: run.evidence ?? null,
            confidence: run.confidence === null ? null : String(run.confidence),
            model: run.model ?? null,
            cost_usd: String(run.costUsd ?? 0),
            generated_at: new Date().toISOString(),
            sow_percent: sowPercent === null ? null : String(sowPercent),
            purchasing_power_level: purchasingPowerLevel,
            watermark_at: facts.watermarkAt,
            generated_by_user_id: run.createdByUserId ?? null,
          }),
        )
        .execute();
    });
    return { consolidated: true as const, run };
  }

  /**
   * Última execução de **geração** para a empresa — `null` se nunca rodou. Execuções de Q&A
   * (`inputSnapshot.kind === "answer"`) ficam de fora: elas não são a análise da conta e não
   * podem valer como cooldown dela (A4).
   */
  async getLatest(tenantContext: TenantContext, companyId: string) {
    const rows = await this.aiRuns.list(tenantContext, {
      agentKey: AGENT_KEY,
      targetType: "company",
      targetId: companyId,
    });
    return (
      rows.find((run) => (run.inputSnapshot as { kind?: unknown } | null)?.kind !== "answer") ??
      null
    );
  }

  /**
   * Mesma janela de `ABANDONED_JOB_WINDOW_MS` (`jobs.service.ts`) aplicada à leitura de
   * `ai_runs`: sem isto, um worker do Temporal morto no meio (doc 06-LICOES.md, achado de
   * 24/09/2026 — a mesma linha `inteligencia-conta` que inspirou este conserto) deixa a linha
   * em `em_execucao` para sempre, e a tela nunca sai de "Gerando…". Única leitura que decide
   * isso para o painel: `getPanel` (estado inicial) e `consolidateRun` (o polling ativo) são os
   * dois únicos pontos deste módulo que devolvem `status` de `ai_runs` para o cliente, e os dois
   * passam por aqui — nunca duas cópias da mesma regra.
   */
  private projectRunStatus(run: { status: string; startedAt: Date | string }): string {
    const isAbandoned =
      run.status === "em_execucao" &&
      Date.now() - new Date(run.startedAt).getTime() > ABANDONED_JOB_WINDOW_MS;
    return isAbandoned ? "abandonada" : run.status;
  }
}

/** Lista curta de whitespace com a adoção real em outras contas — extraída para fora do template. */
function formatWhitespaceList(facts: AccountFacts): string {
  const items = facts.whitespace.whitespace
    .slice(0, 6)
    .map((product) => `${product.name} (${product.adoptedByAccounts} outras contas)`);
  return items.join(", ") || "nenhum";
}

/**
 * O bloco de FATOS que vai no prompt da execução. É o que torna a chamada barata e correta: o
 * modelo recebe os números já contados pelo Postgres e gasta o raciocínio no que é raciocínio.
 *
 * ⚠ Texto compacto de propósito — cada linha aqui é token pago em toda geração.
 */
export function buildFactsPrompt(companyName: string, facts: AccountFacts): string {
  const health = facts.health;
  const lines: string[] = [
    `Empresa alvo: ${companyName}.`,
    "",
    "FATOS JÁ CALCULADOS NO BANCO (verdade estabelecida — use, não recalcule):",
    `- Health score: ${health.score}/100 (${health.severity}).`,
    ...(health.factors.length > 0
      ? health.factors.map((f) => `  · -${f.impact}: ${f.label}`)
      : ["  · nenhum fator negativo encontrado"]),
    `- Oportunidades abertas: ${health.metrics.openOpportunities} (R$ ${health.metrics.openOpportunitiesValue.toLocaleString("pt-BR")}); ganhas 12m: ${health.metrics.wonOpportunities12m}; perdidas 12m: ${health.metrics.lostOpportunities12m}.`,
    `- Contatos ativos: ${health.metrics.contactsTotal} (com papel de decisão: ${health.metrics.contactsWithDecisionRole}).`,
    `- Dias sem interação: ${health.metrics.daysSinceLastInteraction ?? "sem interação registrada"}.`,
    `- Tarefas abertas: ${health.metrics.openTasks} (vencidas: ${health.metrics.overdueTasks}); reuniões nos últimos 90 dias: ${health.metrics.meetings90d}.`,
  ];

  if (facts.risks.length > 0) {
    lines.push("- Riscos detectados:");
    for (const risk of facts.risks.slice(0, 8)) {
      lines.push(`  · [${risk.severity}] ${risk.label} — ${risk.detail}`);
    }
  }

  if (facts.whitespace.available) {
    lines.push(
      `- Já compra: ${facts.whitespace.purchased.map((p) => p.name).join(", ") || "nada registrado"}.`,
      `- Já foi ofertado sem fechar: ${facts.whitespace.offered.map((p) => p.name).join(", ") || "nada"}.`,
      `- Produtos do catálogo que a conta não tem (whitespace, mais adotados primeiro): ${formatWhitespaceList(facts)}.`,
    );
  } else {
    lines.push(`- Catálogo de produtos indisponível: ${facts.whitespace.unavailableReason}`);
  }

  if (facts.benchmark.peerCount >= 3) {
    lines.push(
      `- Comparação com ${facts.benchmark.peerCount} contas similares (${facts.benchmark.criteria}):`,
    );
    for (const metric of facts.benchmark.metrics) {
      lines.push(
        `  · ${metric.label}: esta conta ${metric.accountValue ?? "sem dado"} · mediana das similares ${metric.peerMedian ?? "sem dado"}`,
      );
    }
  } else {
    lines.push(
      `- Sem contas comparáveis suficientes (${facts.benchmark.peerCount} encontradas em ${facts.benchmark.criteria}) — não afirme benchmark.`,
    );
  }

  return lines.join("\n");
}
