import type { Kysely } from "kysely";

/**
 * Fase 8 do plano de produção (doc 14 §8.2) — alçadas de aprovação configuráveis, com
 * hierarquia REAL: quem decide um desconto acima do teto de auto-aprovação deixa de ser
 * "qualquer usuário com a capacidade da faixa" e passa a ser **sempre o gestor real do
 * vendedor que criou a proposta** (`teams.manager_user_id`, resolvido em runtime por
 * `ApprovalTiersService.assertCanDecideDiscount` — ver esse arquivo para a lógica completa).
 *
 * Esta migration cuida só do lado do dado novo que a Fase 8 precisa e que a Fase 3 não previu:
 * um interruptor por organização para "aprovação de desconto acima do teto é permitida". As
 * FAIXAS em si (`approval_tiers`, migration 0042) e a capacidade exigida por faixa
 * (`required_capability`) continuam existindo e continuam sendo verificadas — a capacidade não
 * deixou de importar, só deixou de ser SUFICIENTE sozinha: agora precisa também ser a pessoa
 * certa (o gestor real). Nenhuma migration em `approval_tiers` era necessária para isso.
 *
 * **Por que uma coluna nova em vez de reusar "nenhuma faixa manual configurada" como o
 * interruptor implícito**: o admin já podia "desligar" a aprovação acima do teto apagando as
 * faixas manuais via `PUT /approval-tiers` — mas isso também apaga a CONFIGURAÇÃO (prazo,
 * capacidade exigida), que o admin normalmente quer preservar para religar depois sem
 * reconfigurar tudo. Um booleano separado guarda a intenção sem destruir o resto do dado.
 *
 * Default `true`: preserva o comportamento das organizações já seedadas pela migration 0042
 * (Fase 3), que JÁ têm faixas 2 e 3 manuais funcionando via capacidade. Se o default fosse
 * `false`, esta migration regrediria silenciosamente toda organização existente para
 * "só rejeita" — o próprio defeito que a Fase 3 tinha acabado de corrigir (§4.3 item 5).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("discount_escalation_enabled", "boolean", (c) => c.notNull().defaultTo(true))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("organizations").dropColumn("discount_escalation_enabled").execute();
}
