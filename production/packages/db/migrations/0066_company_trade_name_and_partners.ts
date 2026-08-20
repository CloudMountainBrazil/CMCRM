import { Kysely, sql } from "kysely";

/**
 * Fase 4 do doc 19 ("Empresa por CNPJ") — migração **aditiva**, na mesma disciplina de D08:
 * colunas novas, nada removido, nada reescrito. As empresas já cadastradas ficam com os
 * campos vazios até a próxima consulta real de CNPJ, e nenhuma delas muda de nome.
 *
 * Por que cada coluna existe:
 *
 * - `trade_name` — **nome fantasia**, que passa a ser o APELIDO da empresa e nunca o nome.
 *   O achado que fecha a decisão é literal: pelo fantasia, a matriz da Petrobras
 *   (`33.000.167/0001-01`) se chamaria "PETROBRAS - EDISE" — o nome do edifício-sede.
 *   Quem nomeia a empresa é a razão social (`legal_name`); o fantasia é como as pessoas a
 *   chamam, e as duas informações precisavam de dois lugares.
 * - `cnpj_root` — a **raiz de 8 dígitos**, que é o que identifica a EMPRESA (o CNPJ inteiro
 *   identifica o estabelecimento). É por ela que se descobre que dois cadastros são filiais
 *   da mesma empresa, e não um grupo econômico — a primeira regra do entregável 3. Fica
 *   como coluna própria, com índice, porque a alternativa (`left(tax_id, …)`) não usa índice
 *   e ainda erraria com `tax_id` formatado (`02.914.460/0001-50`), que é como o produto
 *   grava hoje.
 * - `partners` — o **quadro de sócios** publicado pela Receita, como veio. Guardar é o que
 *   permite a regra de "sócio pessoa física em comum": ela compara o documento MASCARADO
 *   (`***981437**`) de uma empresa com o de outra já cadastrada. Vale reparar no que isso
 *   NÃO é: a Receita nunca publica o CPF inteiro, então o dado guardado aqui serve para
 *   comparar duas empresas entre si e não identifica ninguém.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("companies")
    .addColumn("trade_name", "text")
    .addColumn("cnpj_root", "text")
    .addColumn("partners", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .execute();

  await db.schema
    .createIndex("companies_org_cnpj_root_idx")
    .on("companies")
    .columns(["organization_id", "cnpj_root"])
    .execute();

  /**
   * Retroalimenta a raiz das empresas que JÁ têm CNPJ gravado. É a única parte não-vazia
   * desta migration, e ela é derivada: sai dos dígitos do próprio `tax_id`, não de consulta
   * externa nenhuma. Sem isso, uma empresa cadastrada antes desta fase nunca seria
   * reconhecida como matriz da filial que se cadastra depois — e a regra "raiz igual" só
   * valeria para cadastros novos, silenciosamente.
   */
  await sql`
    update companies
       set cnpj_root = left(regexp_replace(tax_id, '\\D', '', 'g'), 8)
     where tax_id is not null
       and length(regexp_replace(tax_id, '\\D', '', 'g')) >= 8
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex("companies_org_cnpj_root_idx").execute();
  await db.schema
    .alterTable("companies")
    .dropColumn("trade_name")
    .dropColumn("cnpj_root")
    .dropColumn("partners")
    .execute();
}
