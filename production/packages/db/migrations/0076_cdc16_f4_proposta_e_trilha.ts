import { Kysely, sql } from "kysely";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014) — a PROPOSTA que volta
 * completa (D22), o casamento de itens (D23), o carimbo de aprovação que o CRM não reabre (D24) e
 * a TRILHA DE VALOR (D21), da qual sai o KPI de estimativa contra realidade.
 *
 * ## Por que a proposta do PreSales entra em `proposals`, e não numa tabela própria
 *
 * Porque ela É uma proposta da oportunidade, e o vendedor a lê na mesma aba em que lê as outras.
 * Uma tabela paralela daria duas listas de proposta na mesma oportunidade, duas somas de valor e
 * duas versões da verdade — e a decisão D22 existe justamente para que o histórico de versões seja
 * UM só, analisável de ponta a ponta ("tempo de negociação e evolução do desconto").
 *
 * O que torna isso possível sem sincronizar catálogo (D23) já estava aqui desde a Fase 8:
 * `proposal_items.product_id` é anulável e cada item guarda cópia própria de `description` e
 * `unit_price`. O item que casa por código aponta para o produto; o que não casa entra solto, com o
 * código que veio guardado ao lado — `external_code`, a coluna que esta migration acrescenta.
 * Descartar o código do item que não casou seria jogar fora exatamente o dado que faria o
 * casamento acontecer quando o produto fosse cadastrado depois.
 *
 * ## E por que a proveniência é tabela separada
 *
 * `proposals` é do módulo `proposals` e tem uma dúzia de leitores. As doze colunas que descrevem a
 * ORIGEM (qual demanda, qual proposta lá, o carimbo de quem aprovou, o documento e seu sha256)
 * interessam a um leitor só, e ficariam nulas em toda proposta nascida no CRM — que é a maioria.
 * `presales_proposal_provenance` guarda isso, uma linha por proposta, e `proposals` recebe UMA
 * coluna: `origin`. Uma coluna, porque a alçada (D24) precisa distinguir as duas espécies sem
 * pagar um join, e porque a tela precisa dizer de onde a proposta veio antes de abrir qualquer
 * detalhe.
 *
 * ## A versão do contrato não é a versão do CRM
 *
 * `proposals.version` é sequencial POR OPORTUNIDADE — é assim que `ProposalsService.create` a
 * calcula, e é o número que o vendedor vê. A versão do contrato é a do PreSales, por proposta de
 * lá, e é ela que endereça `PUT /demands/{ref}/proposals/{version}/document`. São coisas
 * diferentes com o mesmo nome, e igualá-las quebraria uma das duas assim que uma oportunidade
 * tivesse duas demandas (D26). Por isso a versão que veio mora na proveniência
 * (`presales_version`), e é ela que forma a chave natural do 409 do contrato.
 *
 * ## A trilha de valor
 *
 * `opportunity_value_trail` é append-only e existe porque D21 trocou "duas colunas de valor" por
 * "uma coluna e um rastro". A escolha só se paga se o rastro guardar, junto de cada mudança, a
 * ETAPA do funil no instante em que ela aconteceu — é esse par (valor, etapa daquele momento) que
 * permite medir estimativa contra realidade por etapa. `stage_name` viaja ao lado de `stage_id`
 * pelo mesmo motivo pelo qual o item da proposta guarda cópia da descrição: renomear a etapa
 * amanhã não pode reescrever o que se sabia ontem.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- proveniência da proposta -----------------------------------------------------------------

  // 'crm' | 'presales'. `default 'crm'` e não nulo: toda proposta que já existe nasceu no CRM, e
  // isso é fato, não suposição — não há proposta vinda do PreSales antes desta fase.
  await sql`alter table proposals add column origin text not null default 'crm'`.execute(db);
  await sql`alter table proposals add constraint proposals_origin_check check (origin in ('crm','presales'))`.execute(
    db,
  );

  // O código que veio do outro lado, casando ou não. Fica ao lado de `product_id`, que continua
  // sendo a ligação real com o catálogo: o código é o que o PreSales chamou o item, o `product_id`
  // é o que o CRM reconheceu.
  await sql`alter table proposal_items add column external_code text`.execute(db);

  await db.schema
    .createTable("presales_proposal_provenance")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("proposal_id", "uuid", (c) =>
      c.notNull().references("proposals.id").onDelete("cascade"),
    )
    .addColumn("demand_id", "uuid", (c) =>
      c.notNull().references("presales_demands.id").onDelete("cascade"),
    )
    .addColumn("presales_proposal_id", "text", (c) => c.notNull())
    .addColumn("presales_version", "integer", (c) => c.notNull())
    // O status COMO VEIO, nos oito valores do contrato. `proposals.status` tem quatro, e o mapa
    // entre eles perde informação de propósito ('in_approval', 'revised' e 'expired' não existem
    // no CRM). Guardar o original é o que impede a perda de virar reescrita: a tela mostra o
    // estado do CRM e pode dizer, em voz alta, o que ele significa do lado de lá.
    .addColumn("presales_status", "text", (c) => c.notNull())
    .addColumn("proposal_type", "text")
    .addColumn("payment_terms", "text")
    .addColumn("delivery_terms", "text")
    .addColumn("link", "text")
    // O carimbo da aprovação já feita no PreSales (D24). O CRM REGISTRA e não reabre alçada: estas
    // colunas são a prova documental de que houve um fluxo de aprovação, e não a entrada de um
    // fluxo novo. Nada aqui é FK para `users` — quem aprova do lado de lá não precisa de conta no
    // CRM (D34).
    .addColumn("approved_by_name", "text")
    .addColumn("approved_by_presales_user_id", "text")
    .addColumn("approved_by_crm_user_id", "text")
    .addColumn("approved_at", "timestamptz")
    .addColumn("approval_max_discount_percent", "numeric(6, 3)")
    // O documento sobe SEPARADO do registro (regra 2 do §4 do plano): estes campos chegam
    // declarados no `POST` e só ganham conteúdo no `PUT .../document`. `document_storage_key` nulo
    // com `document_sha256` preenchido é exatamente o estado "declarado, ainda não subiu" — e ele
    // precisa ser distinguível de "não tem documento", que é tudo nulo.
    .addColumn("document_filename", "text")
    .addColumn("document_mime_type", "text")
    .addColumn("document_size_bytes", "bigint")
    .addColumn("document_sha256", "text")
    .addColumn("document_storage_key", "text")
    .addColumn("document_uploaded_at", "timestamptz")
    .addColumn("items_matched", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("items_unmatched", "integer", (c) => c.notNull().defaultTo(0))
    // O instante da CHEGADA, ao lado do `created_at`: mesma razão do `received_at` da timeline.
    .addColumn("received_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  // Uma proposta do CRM, uma proveniência.
  await sql`create unique index presales_proposal_provenance_proposal_key on presales_proposal_provenance (proposal_id)`.execute(
    db,
  );
  // A chave natural do 409 do contrato: a mesma versão da mesma proposta, na mesma demanda, é a
  // MESMA coisa. Chegando com conteúdo diferente, o banco recusa antes de a aplicação decidir — e
  // é essa recusa que garante que "cada versão é registro novo, nunca sobrescrita" (D22) não
  // dependa de nenhuma corrida entre duas entregas simultâneas.
  await sql`create unique index presales_proposal_provenance_version_key on presales_proposal_provenance (organization_id, demand_id, presales_proposal_id, presales_version)`.execute(
    db,
  );
  await sql`create index presales_proposal_provenance_demand_idx on presales_proposal_provenance (organization_id, demand_id, presales_version desc)`.execute(
    db,
  );
  await sql`alter table presales_proposal_provenance enable row level security`.execute(db);
  await sql`alter table presales_proposal_provenance force row level security`.execute(db);
  await sql`create policy presales_proposal_provenance_select on presales_proposal_provenance for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_proposal_provenance_insert on presales_proposal_provenance for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_proposal_provenance_update on presales_proposal_provenance for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_proposal_provenance_delete on presales_proposal_provenance for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on presales_proposal_provenance to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger presales_proposal_provenance_set_updated_at before update on presales_proposal_provenance for each row execute function set_updated_at()`.execute(
    db,
  );

  // --- a trilha de valor (D21) ------------------------------------------------------------------
  await db.schema
    .createTable("opportunity_value_trail")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    // Nulo na primeira linha de uma oportunidade que ainda não tinha valor conhecido. Zero e nulo
    // não são a mesma coisa: "valia zero" e "não se sabia" contam diferente no KPI.
    .addColumn("previous_value", "numeric(14, 2)")
    .addColumn("new_value", "numeric(14, 2)", (c) => c.notNull())
    .addColumn("currency", "text", (c) => c.notNull().defaultTo("BRL"))
    .addColumn("source", "text", (c) => c.notNull())
    // A etapa NAQUELE momento. `stage_id` com `on delete set null` porque a etapa pode ser
    // removida do funil; `stage_name` sobrevive a isso e é o que o relatório lê.
    .addColumn("stage_id", "uuid", (c) => c.references("stages.id").onDelete("set null"))
    .addColumn("stage_name", "text")
    // Quem mudou. `user_id` quando é gente do CRM; `name` sempre — do lado do PreSales quem age
    // não tem conta aqui (D34), e uma trilha sem autor não responde "por vendedor".
    .addColumn("changed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("changed_by_name", "text")
    // De onde veio, quando veio de fora. Permite reconstruir a origem exata de uma linha sem
    // adivinhar a partir de `source`.
    .addColumn("presales_demand_id", "uuid", (c) =>
      c.references("presales_demands.id").onDelete("set null"),
    )
    .addColumn("proposal_id", "uuid", (c) => c.references("proposals.id").onDelete("set null"))
    .addColumn("note", "text")
    // O instante do FATO, como a timeline da F3 já faz.
    .addColumn("occurred_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`alter table opportunity_value_trail add constraint opportunity_value_trail_source_check check (source in ('vendedor','ia','pricing','proposal'))`.execute(
    db,
  );
  await sql`create index opportunity_value_trail_org_opp_idx on opportunity_value_trail (organization_id, opportunity_id, occurred_at desc)`.execute(
    db,
  );
  // O índice do KPI: agrega por vendedor e por etapa dentro de uma janela de tempo.
  await sql`create index opportunity_value_trail_kpi_idx on opportunity_value_trail (organization_id, occurred_at desc)`.execute(
    db,
  );
  await sql`alter table opportunity_value_trail enable row level security`.execute(db);
  await sql`alter table opportunity_value_trail force row level security`.execute(db);
  await sql`create policy opportunity_value_trail_select on opportunity_value_trail for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_value_trail_insert on opportunity_value_trail for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  // Sem policy de UPDATE nem de DELETE, e a ausência é a decisão: a trilha é append-only. Uma
  // linha corrigida depois seria uma medição corrigida depois, e o KPI perderia o sentido.
  await sql`grant select, insert on opportunity_value_trail to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("opportunity_value_trail").ifExists().execute();
  await db.schema.dropTable("presales_proposal_provenance").ifExists().execute();
  await sql`alter table proposal_items drop column if exists external_code`.execute(db);
  await sql`alter table proposals drop constraint if exists proposals_origin_check`.execute(db);
  await sql`alter table proposals drop column if exists origin`.execute(db);
}
