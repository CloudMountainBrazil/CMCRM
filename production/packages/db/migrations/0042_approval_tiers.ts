import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 — "alçadas de aprovação com faixas, níveis,
 * prazo e escalonamento") e **correção do §4.3 item 5**, que era a pendência mais grave herdada
 * da Fase 1: *a fila de aprovação de desconto não tinha decisão de "aprovar" possível*.
 *
 * O beco sem saída, em duas frases: um item só entra na fila por EXCEDER
 * `organizations.discount_approval_threshold_percent`, e o fix de CMCRM-P4-001
 * (`proposals.service.ts#markItemDiscountApproved`) bloqueia aprovar qualquer item acima desse
 * MESMO teto. Resultado: na prática só era possível rejeitar (o desconto era capado no
 * limite), e "aprovação parcial" existia na UI sem nunca poder ter um item aprovado. Aquele
 * fix estava certo — ele apenas declarou, corretamente, que **não existia segunda alçada**.
 *
 * Esta migration cria a segunda (e a terceira). Um único percentual global vira uma **escada de
 * faixas**, e cada faixa diz três coisas: até quanto ela vale, QUEM pode decidir nela (uma
 * capability real, aplicada por guard) e em quanto tempo — com escalonamento automático para a
 * faixa seguinte quando o prazo estoura.
 *
 * **Escada semeada** (decisão do dono do produto, 12/08/2026, opção "3 faixas"):
 * | faixa | desconto | quem decide | prazo | estourou o prazo |
 * |---|---|---|---|---|
 * | 1 | 0% → T | ninguém (automático) | — | — |
 * | 2 | T → 30% | `approvals.decide` (Gestor Comercial) | 24h | sobe para a faixa 3 |
 * | 3 | 30% → 50% | `approvals.decide.exception` (Diretor Comercial) | 48h | — (topo) |
 * | — | acima de 50% | **ninguém**: bloqueado | — | — |
 *
 * ⚠ **`T` é o teto atual de CADA organização, não os 15% do desenho.** O default histórico da
 * coluna é 10% (migration 0011), e semear 15% faria toda organização existente passar a
 * **auto-aprovar** descontos entre 10% e 15% que hoje exigem aprovação — afrouxamento
 * silencioso de controle comercial numa base de 1670 organizações. A faixa 1 herda o teto real
 * que a organização já praticava (comportamento idêntico ao de antes desta migration) e o
 * administrador sobe para 15% na tela, em um campo, quando quiser. Para uma organização no
 * default isso dá 0-10 / 10-30 / 30-50; para uma no desenho do dono, exatamente 0-15 / 15-30 /
 * 30-50.
 *
 * ⚠ Organização com teto atual acima de 30% (configuração possível hoje) não caberia na escada
 * — as faixas 2 e 3 são semeadas com `greatest()` para nunca nascerem invertidas nem
 * sobrepostas, e a faixa 3 nunca nasce abaixo da 2.
 *
 * ⚠ **E com `least(..., 100)`, achado da revisão de segurança desta fase.** O DTO antigo aceitava
 * teto de até 100%: uma organização com 70% faria `tier3.max = 105`, violando o check
 * `max_percent <= 100` e **abortando esta migration com rollback** — travando o upgrade da
 * instalação, com recuperação exigindo corrigir dado à mão em produção antes de repetir o deploy.
 * O `where` evita o caso degenerado de faixa vazia (piso já em 100), que o check
 * `max_percent > min_percent` também recusaria.
 *
 * **`discount_approval_threshold_percent` é REMOVIDA.** Manter a coluna ao lado das faixas
 * daria duas fontes de verdade para o mesmo número — o teto de auto-aprovação passa a ser
 * `max_percent` da faixa 1, lido pelos 4 pontos que consultavam a coluna
 * (`proposals.service.ts` em dois lugares, `approvals.service.ts` e `organizations.service.ts`).
 *
 * **Capability nova `approvals.decide.exception`**: entra no catálogo porque um guard real a
 * aplica (`ApprovalTierGuard`/`markItemDiscountApproved` desta fase) — a regra do
 * `CAPABILITY_CATALOG` é explícita: "uma chave só entra aqui se existir um guard que a aplique
 * de verdade". Ela é semeada num perfil de sistema NOVO ("Diretor Comercial"): sem alguém que
 * a possua, a faixa 3 nasceria tão inalcançável quanto o beco que esta migration corrige —
 * `org_admin` passa sempre por ser papel estrutural, mas depender do admin da instalação para
 * aprovar desconto comercial não é modelo de alçada, é contorno.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("approval_tiers")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // 1-based e contíguo. A ordem das faixas É o nível de alçada.
    .addColumn("level", "integer", (c) => c.notNull())
    .addColumn("min_percent", sql`numeric(5,2)`, (c) => c.notNull())
    .addColumn("max_percent", sql`numeric(5,2)`, (c) => c.notNull())
    // Faixa que não exige decisão humana (só a primeira, na escada semeada).
    .addColumn("auto_approve", "boolean", (c) => c.notNull().defaultTo(false))
    // Capability do CAPABILITY_CATALOG exigida para decidir nesta faixa. Null só faz sentido
    // com `auto_approve = true` — garantido pelo check abaixo.
    .addColumn("required_capability", "text")
    // Prazo para decidir. Null = sem prazo (não escalona por tempo).
    .addColumn("deadline_hours", "integer")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("approval_tiers_org_level_key", ["organization_id", "level"])
    .addCheckConstraint("approval_tiers_level_positive", sql`level >= 1`)
    .addCheckConstraint(
      "approval_tiers_range_valid",
      sql`min_percent >= 0 and max_percent > min_percent and max_percent <= 100`,
    )
    // Uma faixa automática não tem aprovador; uma faixa manual obrigatoriamente tem. Sem este
    // check, um UPDATE mal-intencionado ou desatento criaria de novo uma faixa que ninguém
    // pode decidir — exatamente o defeito do §4.3 item 5.
    .addCheckConstraint(
      "approval_tiers_capability_matches_mode",
      sql`(auto_approve and required_capability is null) or (not auto_approve and required_capability is not null)`,
    )
    .addCheckConstraint(
      "approval_tiers_deadline_positive",
      sql`deadline_hours is null or deadline_hours > 0`,
    )
    .execute();

  await db.schema
    .createIndex("approval_tiers_org_level_idx")
    .on("approval_tiers")
    .columns(["organization_id", "level"])
    .execute();

  await sql`
    create trigger approval_tiers_set_updated_at
      before update on approval_tiers
      for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table approval_tiers enable row level security`.execute(db);
  await sql`alter table approval_tiers force row level security`.execute(db);
  await sql`create policy approval_tiers_select on approval_tiers for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approval_tiers_insert on approval_tiers for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approval_tiers_update on approval_tiers for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approval_tiers_delete on approval_tiers for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on approval_tiers to cmcrm_app`.execute(db);
  await sql`
    create trigger approval_tiers_audit
      after insert or update or delete on approval_tiers
      for each row execute function audit_log_capture()
  `.execute(db);

  /**
   * Semeadura por organização. `t` = teto atual real da organização (preserva comportamento).
   * `greatest()` em cascata garante faixas contíguas, crescentes e nunca invertidas, inclusive
   * para uma organização cujo teto atual já passe de 30%.
   */
  await sql`
    insert into approval_tiers
      (organization_id, level, min_percent, max_percent, auto_approve, required_capability, deadline_hours)
    select o.id, 1, 0, t.tier1_max, true, null, null from organizations o
      cross join lateral (select o.discount_approval_threshold_percent as tier1_max) t
    union all
    select o.id, 2, t.tier1_max, least(greatest(t.tier1_max + 15, 30), 100), false,
           'approvals.decide', 24
      from organizations o
      cross join lateral (select o.discount_approval_threshold_percent as tier1_max) t
     -- Faixa vazia (piso ja em 100) nao e criada: o check max_percent > min_percent a recusaria.
     where t.tier1_max < 100
    union all
    select o.id, 3, least(greatest(t.tier1_max + 15, 30), 100),
           least(greatest(t.tier1_max + 35, 50), 100), false,
           'approvals.decide.exception', 48
      from organizations o
      cross join lateral (select o.discount_approval_threshold_percent as tier1_max) t
     where least(greatest(t.tier1_max + 15, 30), 100) < 100
  `.execute(db);

  /**
   * ⚠ **ESCALONAMENTO POR PRAZO NÃO ESTÁ IMPLEMENTADO** (achado da revisão de segurança desta
   * fase). Estas colunas e o índice existem, e `deadline_hours` é configurável pelo admin, mas
   * **nada escreve nem lê** `required_tier_level`/`current_tier_level`/`deadline_at`/`escalated_at`
   * — nem a API, nem a varredura de SLA do Temporal. `ApprovalTiersService.deadlineFor()` foi
   * escrito e não tem chamador. Ou seja: o prazo que o administrador configura hoje **não tem
   * efeito nenhum**. O schema fica porque a decisão do dono (12/08/2026) inclui prazo e
   * escalonamento e criar a coluna depois exigiria outra migration — mas quem implementar começa do
   * zero na varredura. Registrado no §4.3 do doc 14.
   *
   * Quando existir: a aprovação sabe em QUE faixa está e até quando. `deadline_at` é
   * calculado na criação a partir do `deadline_hours` da faixa; a varredura de SLA que já roda
   * no Temporal promove `current_tier_level` para a faixa seguinte quando o prazo estoura.
   *
   * `required_tier_level` é a faixa onde a aprovação NASCEU (pelo percentual do desconto) e não
   * muda; `current_tier_level` é quem responde agora. Guardar os dois é o que permite dizer na
   * tela "nasceu no Gestor, está no Diretor porque o prazo estourou" em vez de só mostrar o
   * estado final sem história.
   */
  await db.schema
    .alterTable("approvals")
    .addColumn("required_tier_level", "integer")
    .addColumn("current_tier_level", "integer")
    .addColumn("deadline_at", "timestamptz")
    .addColumn("escalated_at", "timestamptz")
    .execute();

  // Consulta real da varredura de escalonamento: pendentes com prazo já vencido.
  await sql`
    create index approvals_pending_deadline_idx
      on approvals (deadline_at)
      where status = 'pendente' and deadline_at is not null
  `.execute(db);

  /**
   * Aprovações que já existem ficam com as colunas novas nulas de propósito: elas nasceram sob
   * o regime de um único teto e não há como saber em que faixa teriam caído sem inventar dado
   * (doc 14 §1.2 princípio 5). A UI mostra "faixa não registrada" nelas, e a decisão delas
   * segue exigindo `approvals.decide` — o comportamento que já tinham.
   */

  await db.schema
    .alterTable("organizations")
    .dropColumn("discount_approval_threshold_percent")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("discount_approval_threshold_percent", sql`numeric(5,2)`, (c) =>
      c.notNull().defaultTo(10),
    )
    .execute();

  // Volta o teto único a partir da faixa automática (a 1, na escada semeada).
  await sql`
    update organizations o
       set discount_approval_threshold_percent = t.max_percent
      from approval_tiers t
     where t.organization_id = o.id and t.auto_approve
  `.execute(db);

  await sql`drop index if exists approvals_pending_deadline_idx`.execute(db);
  await db.schema
    .alterTable("approvals")
    .dropColumn("escalated_at")
    .dropColumn("deadline_at")
    .dropColumn("current_tier_level")
    .dropColumn("required_tier_level")
    .execute();

  await sql`drop trigger if exists approval_tiers_audit on approval_tiers`.execute(db);
  await db.schema.dropTable("approval_tiers").execute();
}
