import { sql, type Kysely } from "kysely";
import { withScheduler, withTenant, type Database, diaDaOrganizacao, fusoDaOrganizacao } from "db";

/**
 * Fase 7 do doc 14 — digest proativo do Meu Dia. Decisão de custo já tomada (registrada no
 * prompt desta fase): **nunca gera uma segunda análise**. `daily_briefings` (migration 0054)
 * já garante 1 chamada de IA por dia por usuário via índice único
 * (`organization_id, user_id, briefing_date`) — este sweep só ADIANTA a geração de manhã para
 * quem optou (`today_digest_preferences.digest_enabled`), reaproveitando o MESMO texto se o
 * usuário também clicar "Gerar briefing" manualmente depois (o índice único garante que isso
 * nunca dispara uma segunda chamada paga).
 *
 * Mesmo desenho de duas fases de `analysis-schedule-sweep.ts`: este arquivo é só a fase
 * "preparar" (decide due/pular, reserva a linha de `daily_briefings`/`ai_runs` quando precisa
 * gerar) — quem efetivamente chama `aiAgentRunWorkflow` como child workflow e depois envia o
 * e-mail é o workflow (`dailyDigestSweepWorkflow`, `workflows.ts`), porque só um
 * WORKFLOW pode iniciar child workflow (uma Activity não pode).
 *
 * O prompt é IDÊNTICO ao de `TodayBriefingService.generate` (`apps/api/src/modules/today/
 * today-briefing.service.ts`) — copiado aqui de propósito (2 processos independentemente
 * deployáveis, sem pacote de workspace compartilhado para lógica de negócio, mesmo motivo já
 * documentado em `token-crypto.ts`/`watch-renewal-timing.ts`). Mudar um sem mudar o outro faz
 * o digest e o clique manual devolverem textos com formatos diferentes — checar os dois na
 * revisão de qualquer mudança de prompt.
 */
export const DAILY_BRIEFING_PROMPT =
  "Gere o briefing do dia deste usuário em EXATAMENTE 3 linhas curtas, em português, cada uma começando com '- '. Use as ferramentas para ler as tarefas abertas, os leads e as oportunidades REAIS dele. Linha 1: a prioridade do dia e por quê. Linha 2: o maior risco aberto. Linha 3: uma ação concreta sugerida. Se não houver dado real, diga isso na linha correspondente em vez de inventar.";

export interface DigestGenerationNeeded {
  runId: string;
  organizationId: string;
  userId: string;
  requestedByUserEmail: string;
}

export interface DigestReadyToSend {
  organizationId: string;
  userId: string;
}

export interface DigestSkipped {
  organizationId: string;
  userId: string;
  reason: string;
}

export interface DailyDigestSweepResult {
  due: number;
  needsGeneration: DigestGenerationNeeded[];
  readyToSend: DigestReadyToSend[];
  skipped: DigestSkipped[];
  errors: string[];
}

/**
 * Mesma restrição de leitura cross-tenant documentada em `analysis-schedule-sweep.ts`:
 * `withScheduler()` só lê `organizations.id` (policy já existente desde a migration 0005);
 * tudo o resto roda dentro de `withTenant()`, um tenant por vez.
 */
export async function runDailyDigestSweep(
  db: Kysely<Database>,
  now = new Date(),
): Promise<DailyDigestSweepResult> {
  const result: DailyDigestSweepResult = {
    due: 0,
    needsGeneration: [],
    readyToSend: [],
    skipped: [],
    errors: [],
  };
  const organizations = await withScheduler(db, (trx) =>
    trx.selectFrom("organizations").select(["id"]).execute(),
  );

  for (const organization of organizations) {
    try {
      await withTenant(db, { organizationId: organization.id }, async (trx) => {
        const fuso = await fusoDaOrganizacao(trx, organization.id);
        const todayStr = diaDaOrganizacao(fuso, now);
        const dueUsers = await trx
          .selectFrom("today_digest_preferences")
          .innerJoin("users", "users.id", "today_digest_preferences.user_id")
          .select([
            "today_digest_preferences.user_id as userId",
            "today_digest_preferences.digest_channel as digestChannel",
            "users.email as email",
            "users.status as userStatus",
          ])
          .where("today_digest_preferences.digest_enabled", "=", true)
          .where(
            sql<boolean>`(today_digest_preferences.last_digest_sent_at is null or (today_digest_preferences.last_digest_sent_at at time zone ${fuso})::date < ${todayStr}::date)`,
          )
          .execute();
        if (dueUsers.length === 0) return;
        result.due += dueUsers.length;

        for (const user of dueUsers) {
          if (user.userStatus !== "ativo") {
            result.skipped.push({
              organizationId: organization.id,
              userId: user.userId,
              reason: "pulado_usuario_inativo",
            });
            continue;
          }

          // Canal ausente (usuário nunca escolheu um, estado inconsistente improvável mas
          // possível se a preferência foi ligada por outro caminho) ou um valor antigo que não
          // existe mais (o canal WhatsApp foi descontinuado e a migration 0082 já converteu
          // toda preferência `whatsapp` para `email` — esta checagem é defesa extra, não o
          // caminho esperado) — pula honesto, nunca adivinha um canal.
          if (user.digestChannel !== "email") {
            result.skipped.push({
              organizationId: organization.id,
              userId: user.userId,
              reason: "pulado_canal_ausente",
            });
            continue;
          }

          // Degrada com elegância ANTES de gastar com geração — mesmo espírito de
          // `pulado_orcamento`/`pulado_ia_desligada` do sweep de Análise de IA: sem canal
          // real para entregar, gerar o briefing seria custo sem entrega nenhuma.
          const channelAvailable =
            user.digestChannel === "email"
              ? await trx
                  .selectFrom("integration_custom_email_connections")
                  .select(["id"])
                  .where("user_id", "is", null)
                  .where("status", "=", "conectado")
                  .executeTakeFirst()
              : Boolean(process.env.META_ACCESS_TOKEN && process.env.META_PHONE_NUMBER_ID);
          if (!channelAvailable) {
            result.skipped.push({
              organizationId: organization.id,
              userId: user.userId,
              reason: "pulado_canal_nao_configurado",
            });
            continue;
          }

          const briefing = await trx
            .selectFrom("daily_briefings")
            .select(["status", "ai_run_id as aiRunId"])
            .where("user_id", "=", user.userId)
            .where(sql<boolean>`briefing_date = ${todayStr}::date`)
            .executeTakeFirst();

          if (!briefing) {
            // Mesmo padrão de reserva atômica de `TodayBriefingService.generate` — o índice
            // único garante que, se o usuário TAMBÉM clicar "Gerar briefing" na mesma janela,
            // só uma das duas tentativas ganha a linha (a outra lê o resultado da que ganhou).
            const reserved = await trx
              .insertInto("daily_briefings")
              .values({
                organization_id: organization.id,
                user_id: user.userId,
                briefing_date: todayStr,
                lines: JSON.stringify([]),
                ai_run_id: null,
                status: "em_execucao",
              })
              .onConflict((oc) =>
                oc.columns(["organization_id", "user_id", "briefing_date"]).doNothing(),
              )
              .returning("id")
              .executeTakeFirst();
            if (!reserved) {
              // Perdeu a corrida (o clique manual do usuário chegou primeiro) — o estado real
              // já existe, o próximo ciclo do sweep (ou o `readyToSend` de hoje, se já
              // concluiu a tempo) trata o envio.
              result.skipped.push({
                organizationId: organization.id,
                userId: user.userId,
                reason: "pulado_corrida_com_geracao_manual",
              });
              return;
            }
            const run = await trx
              .insertInto("ai_runs")
              .values({
                organization_id: organization.id,
                agent_key: "assistente-comercial",
                trigger_type: "agendado",
                mode: "real",
                target_type: null,
                target_id: null,
                status: "em_execucao",
                input_snapshot: JSON.stringify({ prompt: DAILY_BRIEFING_PROMPT }),
                created_by_user_id: user.userId,
              })
              .returning("id")
              .executeTakeFirstOrThrow();
            await trx
              .updateTable("daily_briefings")
              .set({ ai_run_id: run.id })
              .where("id", "=", reserved.id)
              .execute();
            result.needsGeneration.push({
              runId: run.id,
              organizationId: organization.id,
              userId: user.userId,
              requestedByUserEmail: user.email,
            });
          } else if (briefing.status === "concluido") {
            result.readyToSend.push({ organizationId: organization.id, userId: user.userId });
          } else if (briefing.status === "em_execucao") {
            result.skipped.push({
              organizationId: organization.id,
              userId: user.userId,
              reason: "pulado_geracao_ja_em_execucao",
            });
          } else {
            // 'falha' — não retenta automaticamente nesta fase (evita loop de retry
            // silencioso batendo orçamento todo dia); decisão registrada aqui, não escondida.
            result.skipped.push({
              organizationId: organization.id,
              userId: user.userId,
              reason: "pulado_geracao_falhou_anteriormente",
            });
          }
        }
      });
    } catch (err) {
      result.errors.push(
        `organização ${organization.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return result;
}
