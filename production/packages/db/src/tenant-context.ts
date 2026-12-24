import { AsyncLocalStorage } from "node:async_hooks";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "./types.js";

export interface TenantContext {
  organizationId: string;
  /** Ausente em jobs de sistema — audit_log grava actor_user_id nulo nesse caso. */
  userId?: string;
  /**
   * Fase 11 (doc 10 §3): `users.id` real (Postgres), resolvido por `JwtAuthGuard` a partir do
   * e-mail do claim — distinto de `userId` acima (que continua sendo o `sub` do Keycloak,
   * não mude esse significado, é usado em outros pontos do código que esperam o sub).
   * Ausente quando o e-mail do token não bate com nenhum `users.id` da organização (edge
   * case raro) ou em jobs de sistema. É este campo, não `userId`, que popula
   * `audit_log.actor_user_id` via `audit_log_capture()` (migration 0013).
   */
  actorUserId?: string;
  /**
   * Fase 6, item 4 (doc 10 §3): correlação de auditoria com log estruturado/tracing.
   * Opcionais e propagados por `set_config(..., true)` (transaction-local, mesmo padrão
   * de `actorUserId`) — ausentes em jobs de sistema/scheduler (varredura de SLA, polling
   * de e-mail/calendário), que não se originam de uma requisição HTTP com `request_id`
   * próprio; `audit_log.request_id`/`trace_id` (migration 0014) gravam `null` nesse caso,
   * mesmo comportamento já estabelecido para `actor_user_id` nulo.
   */
  requestId?: string;
  traceId?: string;
  /**
   * Migration 0123 (CMIaM, F3): o SERVIÇO que age (`'cmiam'` na API de máquina), gravado em
   * `app.current_actor_service` e copiado para `audit_log.actor_service` pelos gatilhos. Com
   * `'cmiam'`, o gatilho de `users` omite nome, e-mail, telefone e cargo. Ausente em requisição
   * de pessoa e em job — `actor_service` fica nulo.
   */
  actorService?: string;
  /**
   * Detalhe do ator, em JSON, para `audit_log.changes`: só as chaves `actor_machine`,
   * `actor_human` e `os_operator` chegam à trilha (o resto é descartado em `audit_actor_context()`).
   */
  actorContext?: Record<string, unknown>;
}

interface TransacaoPartilhada {
  db: Kysely<Database>;
  chave: string;
  trx: Transaction<Database>;
  fila: Promise<unknown>;
  /** `false` depois do commit: trabalho solto que sobrar abre a própria transação. */
  viva: { sim: boolean };
}

const partilhada = new AsyncLocalStorage<TransacaoPartilhada>();

/** Tudo o que vai para os `set_config` (RLS e trilha). Contexto diferente, transação diferente. */
function chaveDoContexto(c: TenantContext): string {
  return JSON.stringify([
    c.organizationId,
    c.userId ?? null,
    c.actorUserId ?? null,
    c.requestId ?? null,
    c.traceId ?? null,
    c.actorService ?? null,
    c.actorContext ?? null,
  ]);
}

/**
 * Teto de transações partilhadas ao mesmo tempo. Quem segura uma conexão e precisa de outra
 * (contexto diferente lá dentro) não pode achar o pool (10) todo ocupado por outros iguais.
 */
const MAX_PARTILHADAS = 4;
let abertas = 0;

/**
 * Roda uma LEITURA composta numa transação só: todo `withTenant` chamado dentro de `trabalho` com
 * o mesmo banco e o mesmo contexto reaproveita a transação (um BEGIN e um `set_config` em vez de
 * dezenas). RLS e trilha são as mesmas, porque o contexto é o mesmo.
 *
 * Se algo falhar lá dentro, a transação fica abortada e contaminaria o resto. Aí ela é desfeita e
 * `trabalho` roda DE NOVO do jeito antigo, uma transação por chamada, onde cada falha fica no seu
 * lugar. Por isso `trabalho` precisa poder rodar duas vezes: nada de efeito fora do banco.
 */
export async function comTransacaoUnica<T>(
  db: Kysely<Database>,
  context: TenantContext,
  trabalho: () => Promise<T>,
): Promise<T> {
  if (partilhada.getStore() || abertas >= MAX_PARTILHADAS) return trabalho();
  abertas += 1;
  try {
    return await withTenant(db, context, async (trx) => {
      const viva = { sim: true };
      try {
        const resultado = await partilhada.run(
          { db, chave: chaveDoContexto(context), trx, fila: Promise.resolve(), viva },
          trabalho,
        );
        // Erro engolido por um `catch` lá dentro deixa a transação abortada: esta consulta acusa.
        await sql`select 1`.execute(trx);
        return resultado;
      } finally {
        viva.sim = false;
      }
    });
  } catch {
    return await trabalho();
  } finally {
    abertas -= 1;
  }
}

/**
 * Padrão provado no Gate E, Spike 2 (ADR 0002 §3.2/§3.3) — copiado tal qual, não
 * reinventado (doc 10 §2 item 4). `set_config(..., true)` é transaction-local: ao fim da
 * transação o Postgres descarta a config, então a conexão física volta "limpa" ao pool
 * mesmo sob reuso agressivo de conexão (`pg.Pool`). A variante `false` (nível de sessão)
 * vaza tenant entre requisições que reusam a mesma conexão — não usar.
 */
export async function withTenant<T>(
  db: Kysely<Database>,
  context: TenantContext,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  const atual = partilhada.getStore();
  if (atual?.viva.sim && atual.db === db && atual.chave === chaveDoContexto(context)) {
    // Uma conexão só: as chamadas irmãs entram em fila; a chamada de dentro de `fn` ganha fila
    // própria (senão esperaria por si mesma).
    const vez = atual.fila.then(() =>
      partilhada.run({ ...atual, fila: Promise.resolve() }, () => fn(atual.trx)),
    );
    atual.fila = vez.catch(() => undefined);
    return vez;
  }
  return db.transaction().execute(async (trx) => {
    // As seis variáveis vão num SELECT só: cada `set_config` separado era uma ida ao banco, e
    // toda transação do produto pagava as seis. Continuam transaction-local (`true`).
    //
    // - `app.current_user_id` carrega o sub do Keycloak;
    // - `app.current_actor_user_id` (Fase 11, doc 10 §3) é o `users.id` que
    //   `audit_log_capture()` (migration 0013) grava em `audit_log.actor_user_id`;
    // - `app.current_request_id`/`app.current_trace_id` (Fase 6, item 4; migration 0014) tornam
    //   a linha de auditoria rastreável até o log/trace da requisição;
    // - `app.current_actor_service`/`app.current_actor_context` (migration 0123, CMIaM F3):
    //   nulas quando ausentes, então `audit_log.actor_service` fica nulo.
    const actorContext = context.actorContext ? JSON.stringify(context.actorContext) : null;
    await sql`select
      set_config('app.current_org_id', ${context.organizationId}, true),
      set_config('app.current_user_id', ${context.userId ?? null}, true),
      set_config('app.current_actor_user_id', ${context.actorUserId ?? null}, true),
      set_config('app.current_request_id', ${context.requestId ?? null}, true),
      set_config('app.current_trace_id', ${context.traceId ?? null}, true),
      set_config('app.current_actor_service', ${context.actorService ?? null}, true),
      set_config('app.current_actor_context', ${actorContext}, true)`.execute(trx);
    return fn(trx);
  });
}

/**
 * Fase 3 (doc 10 §3): primeiro job de sistema que precisa enumerar organizações
 * ATRAVÉS de tenants (varredura de SLA/reatribuição de lead parado via Temporal,
 * ADR 0003) — `withTenant()` não serve aqui de propósito (não há UM tenant, é a
 * varredura que decide quais tenants têm oportunidade parada). `organizations`
 * também tem `force row level security` (migration 0002); em vez de um role Postgres
 * novo com BYPASSRLS (superfície de privilégio maior, mesmo risco que motivou o pool
 * `cmcrm_bootstrap` dedicado só a INSERT na Fase 1), reusa o MESMO idioma de GUC
 * transaction-local já provado (`app.current_org_id`) com uma segunda política
 * permissiva só de leitura (`organizations_select_scheduler`, migration 0005) —
 * `cmcrm_app` já tem `grant select` em `organizations` desde a Fase 1, só faltava a
 * política.
 *
 * CMCRM-P3-005 (Fase 3, segurança — Alto, mitigado com controle compensatório, não
 * eliminado estruturalmente): existem hoje 5 policies `*_select_scheduler` (não 1) —
 * `organizations` (migration 0005), `integration_connections`/`integration_watches`
 * (0009), `integration_custom_email_connections` (0017),
 * `integration_calendar_connections` (0020) — TODAS sem recorte de coluna: dentro de um
 * bloco `withScheduler()`, `cmcrm_app` pode ler QUALQUER coluna de QUALQUER organização
 * dessas tabelas, incluindo credencial de integração cifrada. Os 9 call sites reais de
 * hoje só selecionam `id`/`organization_id`/chave de lookup (revisão manual linha a
 * linha confirmou isso), mas nada no BANCO impede um `select *` mais largo amanhã — 5
 * dos 9 call sites ficam em rota HTTP, 3 sem `JwtAuthGuard`. Fix estrutural completo
 * (reescrever as 5 policies como views `security_barrier` de coluna restrita) fica
 * registrado como recomendação para a Fase 4/5 na matriz de achados — arriscado demais
 * para aplicar sem uma rodada dedicada de migração+teste de banco. Controle
 * compensatório aplicado nesta fase:
 * `apps/api/test/unit/with-scheduler-allowlist.spec.ts` quebra o CI se qualquer arquivo
 * fora da lista abaixo chamar esta função — mantenha a allowlist do teste (não só este
 * comentário) atualizada a cada novo uso real:
 * `apps/api/src/modules/integrations/integrations-webhook.controller.ts` (2×,
 * webhooks Google Pub/Sub e Microsoft Graph resolvendo tenant antes de existir sessão);
 * `apps/api/src/modules/integrations/calendar-connections/calendar-connections.service.ts`
 * (1×); `apps/api/src/modules/integrations/integrations.service.ts` (2×, callbacks
 * OAuth); `apps/api/src/modules/communications/communications-webhook.controller.ts`
 * (1×, webhook WhatsApp resolvendo `organization_id` a partir de `phone_number_id`);
 * `infra/temporal/src/activities.ts` (3×, `withScheduler()` só para enumerar
 * `organizations.id`, todo acesso a dado de negócio depois disso passa por
 * `withTenant()` por organização — `runSlaSweep`/`runImapPoll`/`runCalendarPoll`);
 * `infra/temporal/src/privacy/retention-sweep.ts` (1×, Fase 1 do doc 14 — enumera as
 * políticas de retenção ligadas via a policy `data_retention_policies_select_scheduler`
 * da migration 0038, e apaga sempre dentro de `withTenant()` por organização).
 */
export async function withScheduler<T>(
  db: Kysely<Database>,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.is_scheduler', 'true', true)`.execute(trx);
    return fn(trx);
  });
}

/**
 * F4 do doc 17 (01/09/2026) — a janela em que ainda NÃO se sabe qual é o tenant, porque
 * descobri-lo é o trabalho.
 *
 * O login recebe um e-mail e uma senha. `users` tem RLS forçada por `organization_id =
 * current_org_id()`, e a organização é justamente o que a consulta precisa DESCOBRIR: sem uma
 * janela como esta, `withTenant()` teria de receber a organização vinda do cliente, que é deixar
 * o chamador escolher o próprio recorte — o contrário do que a fronteira existe para fazer.
 *
 * Reusa o mesmo idioma de `withScheduler()` acima (GUC transaction-local + policy permissiva),
 * em vez de um role Postgres com BYPASSRLS: privilégio que dura uma transação, e não para sempre.
 * A policy correspondente é `users_select_auth` (migration 0084) e é **só de SELECT** — dentro
 * desta janela nada pode ser escrito em `users` fora do tenant.
 *
 * ## O que ela abre, e o que segura
 *
 * Dentro deste bloco, `cmcrm_app` pode LER qualquer coluna de qualquer organização em `users` —
 * o mesmo risco, com o mesmo nome, das 5 policies `*_select_scheduler` documentadas acima
 * (CMCRM-P3-005). O controle é o mesmo, e é por isso que o call site é UM:
 *
 *   `apps/api/src/modules/auth/auth.service.ts` — `candidatosPorEmail()`, que seleciona as
 *   colunas nominalmente e devolve só o que o login precisa comparar.
 *
 * `apps/api/test/unit/with-auth-allowlist.spec.ts` quebra a CI se qualquer outro arquivo passar
 * a chamar esta função. Se um uso novo for legítimo, ele entra na allowlist DO TESTE — não só
 * neste comentário, que ninguém executa.
 *
 * Depois do login, nada mais precisa disto: o refresh resolve o tenant pela linha da sessão
 * (`user_sessions.organization_id`), e daí em diante tudo volta a passar por `withTenant()`.
 */
export async function withAuth<T>(
  db: Kysely<Database>,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.is_authenticating', 'true', true)`.execute(trx);
    return fn(trx);
  });
}
