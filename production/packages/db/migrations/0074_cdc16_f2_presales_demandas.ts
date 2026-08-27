import { Kysely, sql } from "kysely";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014) — o CMCRM passa a
 * ENVIAR: a chave do par que o CMSaaS entrega, a Demanda e os documentos que sobem um a um.
 *
 * ## Três tabelas, e duas naturezas diferentes
 *
 * `platform_presales_pair` é da INSTALAÇÃO, não de um tenant: a chave do par é uma só para o
 * deploy inteiro, como a `platform_cmsaas_credential` da 0070 e o `platform_installation_status`
 * da 0014. Sem `organization_id`, sem RLS, `id = 'singleton'` com CHECK — mesmo precedente, mesmo
 * raciocínio: dado que não pertence a nenhuma organização não pode ser recortado por uma.
 *
 * As outras duas são de NEGÓCIO e nascem com RLS: uma demanda é de uma oportunidade, que é de uma
 * organização. Um vendedor de um tenant não pode ver o que outro enviou.
 *
 * ## Por que a chave fica cifrada aqui, se ela chega assinada
 *
 * A assinatura protege o TRÂNSITO (que a chave veio mesmo do CMSaaS e não foi trocada no caminho);
 * ela não protege o repouso. Guardada em claro, a chave do par estaria legível para qualquer
 * consulta ao banco — e ela abre a porta de escrita do outro produto. Cifrada com o mesmo
 * `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` que a credencial do CMSaaS já usa (AES-256-GCM), pela mesma
 * razão pela qual aquela é.
 *
 * ## Por que o envelope inteiro é guardado, e não remontado na hora do envio
 *
 * `envelope` é o corpo EXATO que foi (ou vai ser) enviado ao PreSales, congelado no ato do envio.
 * A retentativa reenvia esses mesmos bytes. Remontar a cada tentativa muda `sent_at` — e o
 * PreSales, que trata `Idempotency-Key` repetida com corpo diferente como 409, recusaria a
 * segunda tentativa com toda a razão. A F1 pagou exatamente esse erro no script de prova dela.
 * `sent_at` é o instante do FATO, não o do envio.
 *
 * ## Por que estado local e estado remoto são colunas separadas
 *
 * `delivery_status` é o que o CMCRM sabe sobre a própria entrega (`pendente`, `entregando`,
 * `entregue`, `falhou`) — é ele que o vendedor vê enquanto o Temporal trabalha, e é o "estado
 * verdadeiro" que D10 exige. `remote_status` é o ciclo da Demanda do outro lado (`queued`,
 * `assigned`, ...), que só existe depois de a entrega ter acontecido e que muda sem o CRM pedir.
 * Uma coluna só teria de mentir sobre um dos dois: uma demanda `queued` cuja entrega falhou na
 * metade dos documentos não é nem uma coisa nem outra.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- platform_presales_pair (instalação, sem RLS) --------------------------------------------
  await db.schema
    .createTable("platform_presales_pair")
    .addColumn("id", "text", (c) => c.primaryKey().defaultTo("singleton"))
    // Chega pelo payload assinado da licença (D39) e é guardada cifrada. Nula quando não há par:
    // é assim que o botão de envio some ao par ser revogado, no primeiro poll seguinte.
    .addColumn("pair_key_encrypted", "text")
    // Últimos 4 caracteres, para a tela dizer QUAL chave está em uso sem exibir material de chave.
    .addColumn("pair_key_hint", "text")
    .addColumn("key_received_at", "timestamptz")
    // Quando a chave SUMIU da licença. Guardado porque "nunca teve" e "tinha e o par foi revogado"
    // pedem mensagens diferentes na tela, e sem esta coluna as duas seriam indistinguíveis.
    .addColumn("key_removed_at", "timestamptz")
    // O ambiente desta instalação, como o CMSaaS o declara na licença. É o outro lado da
    // comparação que marca o par cruzado (D03) — sem ele, o CMCRM saberia o ambiente do PreSales
    // e não teria com o que compará-lo.
    .addColumn("environment", "text")
    // O que o `/pair/verify` do PreSales devolveu na última verificação bem-sucedida.
    .addColumn("presales_installation_id", "text")
    .addColumn("presales_customer_id", "text")
    .addColumn("presales_environment", "text")
    .addColumn("queue_enabled", "boolean")
    .addColumn("verified_at", "timestamptz")
    // O erro da última verificação, quando houve. Fica ao lado do sucesso anterior de propósito: a
    // tela precisa poder dizer "está fora do ar desde as 14h", e não só "não sei".
    .addColumn("verify_error", "text")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`alter table platform_presales_pair add constraint platform_presales_pair_singleton check (id = 'singleton')`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on platform_presales_pair to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger platform_presales_pair_set_updated_at before update on platform_presales_pair for each row execute function set_updated_at()`.execute(
    db,
  );

  // --- presales_demands (negócio, com RLS) -----------------------------------------------------
  await db.schema
    .createTable("presales_demands")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) => c.references("companies.id").onDelete("set null"))
    // Gerado aqui e estável nos dois lados: é o endereço da demanda no PreSales.
    .addColumn("demand_ref", "text", (c) => c.notNull())
    // D26: uma oportunidade gera várias demandas ao longo da vida, e a ordem importa para quem lê
    // o histórico.
    .addColumn("sequence", "integer", (c) => c.notNull())
    // Estável por demanda, e é o que torna a retentativa segura. Nunca regerada.
    .addColumn("idempotency_key", "text", (c) => c.notNull())
    .addColumn("envelope", "jsonb", (c) => c.notNull())
    .addColumn("sheet", "jsonb", (c) => c.notNull())
    .addColumn("objective", "text")
    .addColumn("delivery_status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("delivery_error", "text")
    .addColumn("delivery_attempts", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("delivered_at", "timestamptz")
    .addColumn("remote_status", "text")
    .addColumn("remote_assigned_to", "text")
    .addColumn("remote_assigned_at", "timestamptz")
    .addColumn("remote_project_id", "text")
    .addColumn("remote_returned_reason", "text")
    .addColumn("remote_due_at", "timestamptz")
    .addColumn("remote_state_at", "timestamptz")
    .addColumn("sent_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("sent_at", "timestamptz", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  // Únicos por organização, e não globais: `demand_ref` e `sequence` são endereços dentro do
  // tenant, e um índice global deixaria uma organização descobrir a existência da outra por
  // colisão de chave.
  await sql`create unique index presales_demands_org_ref_key on presales_demands (organization_id, demand_ref)`.execute(
    db,
  );
  await sql`create unique index presales_demands_org_opp_seq_key on presales_demands (organization_id, opportunity_id, sequence)`.execute(
    db,
  );
  await sql`create index presales_demands_org_opportunity_idx on presales_demands (organization_id, opportunity_id, created_at desc)`.execute(
    db,
  );
  await sql`alter table presales_demands add constraint presales_demands_delivery_status_check check (delivery_status in ('pendente','entregando','entregue','falhou'))`.execute(
    db,
  );
  await sql`alter table presales_demands add constraint presales_demands_remote_status_check check (remote_status is null or remote_status in ('queued','assigned','in_analysis','returned','cancelled','completed'))`.execute(
    db,
  );
  await sql`alter table presales_demands enable row level security`.execute(db);
  await sql`alter table presales_demands force row level security`.execute(db);
  await sql`create policy presales_demands_select on presales_demands for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demands_insert on presales_demands for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demands_update on presales_demands for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demands_delete on presales_demands for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on presales_demands to cmcrm_app`.execute(db);
  await sql`create trigger presales_demands_set_updated_at before update on presales_demands for each row execute function set_updated_at()`.execute(
    db,
  );

  // --- presales_demand_documents ---------------------------------------------------------------
  await db.schema
    .createTable("presales_demand_documents")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("demand_id", "uuid", (c) =>
      c.notNull().references("presales_demands.id").onDelete("cascade"),
    )
    // `set null`, e não `cascade`: apagar o documento no CRM não pode apagar o registro de que ele
    // foi enviado. O expurgo do outro lado é a F7, e ele precisa saber o que houve aqui.
    .addColumn("document_id", "uuid", (c) => c.references("documents.id").onDelete("set null"))
    .addColumn("document_ref", "text", (c) => c.notNull())
    .addColumn("filename", "text", (c) => c.notNull())
    .addColumn("mime_type", "text", (c) => c.notNull())
    .addColumn("size_bytes", "bigint", (c) => c.notNull())
    // O que o PreSales confere no upload. É a idempotência deste caminho: hash já conhecido volta
    // 200 sem regravar (D11), e por isso o upload não precisa de Idempotency-Key.
    .addColumn("sha256", "text", (c) => c.notNull())
    .addColumn("extracted_chars", "integer")
    .addColumn("upload_status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("upload_error", "text")
    .addColumn("upload_attempts", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("uploaded_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create unique index presales_demand_documents_demand_ref_key on presales_demand_documents (demand_id, document_ref)`.execute(
    db,
  );
  await sql`create index presales_demand_documents_org_demand_idx on presales_demand_documents (organization_id, demand_id)`.execute(
    db,
  );
  await sql`alter table presales_demand_documents add constraint presales_demand_documents_upload_status_check check (upload_status in ('pendente','enviado','ja_existia','falhou'))`.execute(
    db,
  );
  await sql`alter table presales_demand_documents enable row level security`.execute(db);
  await sql`alter table presales_demand_documents force row level security`.execute(db);
  await sql`create policy presales_demand_documents_select on presales_demand_documents for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_documents_insert on presales_demand_documents for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_documents_update on presales_demand_documents for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_documents_delete on presales_demand_documents for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on presales_demand_documents to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger presales_demand_documents_set_updated_at before update on presales_demand_documents for each row execute function set_updated_at()`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("presales_demand_documents").ifExists().execute();
  await db.schema.dropTable("presales_demands").ifExists().execute();
  await db.schema.dropTable("platform_presales_pair").ifExists().execute();
}
