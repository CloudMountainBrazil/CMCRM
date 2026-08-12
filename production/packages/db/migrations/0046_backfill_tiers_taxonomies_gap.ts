import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5) — fecha a **janela entre migração e deploy**.
 *
 * Achado real, não hipotético: as migrations 0042 (alçadas) e 0043 (taxonomias) semearam as
 * organizações que existiam **no instante em que rodaram**. O código que semeia uma organização
 * nova (`insertApprovalTierSeeds`/`insertTaxonomySeeds`, chamados no bootstrap) só passa a valer
 * quando a API é implantada. Toda organização criada nesse intervalo nasce sem faixa e sem
 * taxonomia — e no `cmcrm-dev-01` isso aconteceu de verdade: **23 organizações** foram criadas
 * entre a migração e este ponto da fase (sessões de teste rodando em paralelo), todas sem faixas.
 *
 * O sintoma seria silencioso e ruim: teto de auto-aprovação 0 (todo desconto exigindo alçada) e
 * `assertCanDecideDiscount()` recusando por "sem alçadas configuradas" — o §4.3 item 5 de volta,
 * só para os tenants dessa janela.
 *
 * Esta migration é a rede: preenche **qualquer** organização que ainda não tenha faixas ou
 * taxonomias, sem tocar em quem já tem. Em produção ela cobre exatamente o mesmo intervalo entre
 * `migrate:up` e o restart da API.
 *
 * ⚠ Escada usada aqui: a **padrão do bootstrap** (0-15 / 15-30 / 30-50), não a ancorada no teto
 * histórico da migration 0042. Estas organizações não têm histórico de teto a preservar — elas
 * nunca tiveram `discount_approval_threshold_percent` (a coluna já não existia quando nasceram),
 * então não há comportamento anterior que possa ser afrouxado em silêncio.
 */
const TAXONOMY_SEEDS: Record<string, readonly [string, string][]> = {
  lead_origin: [
    ["whatsapp", "WhatsApp"],
    ["formulario", "Formulário"],
    ["email", "E-mail"],
    ["evento", "Evento"],
    ["indicacao", "Indicação"],
    ["importacao", "Importação"],
    ["api", "API"],
    ["integracao", "Integração"],
    ["manual", "Manual"],
  ],
  company_type: [
    ["prospect", "Prospect"],
    ["cliente", "Cliente"],
    ["parceiro", "Parceiro"],
    ["distribuidor", "Distribuidor"],
    ["integrador", "Integrador"],
    ["fornecedor", "Fornecedor"],
    ["concorrente", "Concorrente"],
    ["orgao-publico", "Órgão público"],
    ["inativa", "Inativa"],
  ],
  task_priority: [
    ["alta", "Alta"],
    ["media", "Média"],
    ["baixa", "Baixa"],
  ],
  proposal_status: [
    ["rascunho", "Rascunho"],
    ["aceita", "Aceita"],
    ["recusada", "Recusada"],
  ],
};

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- alçadas: só organizações que não têm NENHUMA faixa --------------------------------
  await sql`
    insert into approval_tiers
      (organization_id, level, min_percent, max_percent, auto_approve, required_capability, deadline_hours)
    select o.id, t.level, t.min_percent, t.max_percent, t.auto_approve, t.required_capability, t.deadline_hours
      from organizations o
      cross join (values
        (1, 0::numeric,  15::numeric, true,  null::text,                   null::integer),
        (2, 15::numeric, 30::numeric, false, 'approvals.decide',           24),
        (3, 30::numeric, 50::numeric, false, 'approvals.decide.exception', 48)
      ) as t(level, min_percent, max_percent, auto_approve, required_capability, deadline_hours)
     where not exists (select 1 from approval_tiers x where x.organization_id = o.id)
  `.execute(db);

  // --- taxonomias: por `kind`, só onde aquele kind está vazio ------------------------------
  // Recorte por kind (e não por organização) de propósito: uma organização pode ter recebido
  // parte dos kinds e não outros se um kind novo entrar no catálogo depois.
  for (const [kind, terms] of Object.entries(TAXONOMY_SEEDS)) {
    for (const [index, [slug, label]] of terms.entries()) {
      await sql`
        insert into taxonomy_terms (organization_id, kind, slug, label, sort_order, is_system)
        select o.id, ${kind}, ${slug}, ${label}, ${index}, true
          from organizations o
         where not exists (
                 select 1 from taxonomy_terms x
                  where x.organization_id = o.id and x.kind = ${kind}
               )
        on conflict (organization_id, kind, slug) do nothing
      `.execute(db);
    }
  }
}

export async function down(): Promise<void> {
  /**
   * Sem rollback: esta migration é um backfill idempotente de dado de configuração que as
   * migrations 0042/0043 já criam para todo mundo. Apagar faixas e taxonomias aqui removeria
   * também as das organizações semeadas por aquelas migrations (não há como distinguir a
   * origem de uma linha depois do fato), e deixaria tenants sem alçada — exatamente o estado
   * que esta migration existe para evitar. O `down` de 0042/0043 é quem desfaz as tabelas.
   */
}
