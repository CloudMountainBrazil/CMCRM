import { Kysely, sql } from "kysely";

/**
 * CRM-ENT2 (dono, 07/12/2026) — "no retorno da proposta do Cmpcp venham as informações que a
 * oportunidade precisa para atualizar as abas. BOM, preço, etc".
 *
 * O contrato v1 da porta `external/presales/v1` aceitava propriedades extras e as DESCARTAVA em
 * silêncio (`validarProposta`/`itemDeProposta` leem só chaves conhecidas). O CMPCP passa a mandar
 * campos OPCIONAIS e ADITIVOS (não é v2); esta migration dá a eles onde morar.
 *
 * ## Entrada -> processo -> saída
 * 1. `POST /demands/{ref}/proposals` traz, por item, `part_number`, `manufacturer`, `unit`,
 *    `category`, `specification`, `confidence`, `tax_percent` e `taxes` ({icms, ipi, pis_cofins,
 *    iss, st}); na raiz, `tax_included`, `delivery_days`, `commercial_assumptions`, `exclusions` e
 *    `bom_source`.
 * 2. `registrarProposta` grava nas colunas abaixo; a reentrega da mesma versão ATUALIZA.
 * 3. A aba Produtos (BOM aprovado) e a aba Propostas leem pelo `GET /proposals/:id`.
 *
 * ## Regras
 * - Tudo NULÁVEL: ausente no envelope = NULL, nunca zero (zero é um imposto de verdade). Nenhuma
 *   linha antiga muda e não há backfill.
 * - Margem, custo e markup NÃO têm coluna: o contrato diz que nunca vêm, e o código ignora se vierem.
 * - `confidence` fica guardada para o time comercial; a API a devolve, a tela não a mostra ao
 *   cliente final.
 *
 * ## Reversão
 * `down()` remove as colunas e os checks; o que foi gravado nelas se perde, o resto da proposta fica.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table proposal_items
    add column part_number text null,
    add column manufacturer text null,
    add column unit text null,
    add column category text null,
    add column specification text null,
    add column confidence numeric(5, 4) null,
    add column tax_percent numeric(6, 2) null,
    add column taxes jsonb null,
    add constraint proposal_items_confidence_chk
      check (confidence is null or (confidence >= 0 and confidence <= 1)),
    add constraint proposal_items_tax_percent_chk
      check (tax_percent is null or (tax_percent >= 0 and tax_percent <= 100)),
    add constraint proposal_items_taxes_obj_chk
      check (taxes is null or jsonb_typeof(taxes) = 'object')`.execute(db);

  await sql`alter table presales_proposal_provenance
    add column tax_included boolean null,
    add column delivery_days integer null,
    add column commercial_assumptions text null,
    add column exclusions text null,
    add column bom_source text null,
    add constraint presales_proposal_provenance_delivery_days_chk
      check (delivery_days is null or delivery_days >= 0),
    add constraint presales_proposal_provenance_bom_source_chk
      check (bom_source is null or bom_source in ('pricing_sheet', 'manual_table'))`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table presales_proposal_provenance
    drop constraint presales_proposal_provenance_bom_source_chk,
    drop constraint presales_proposal_provenance_delivery_days_chk,
    drop column bom_source,
    drop column exclusions,
    drop column commercial_assumptions,
    drop column delivery_days,
    drop column tax_included`.execute(db);

  await sql`alter table proposal_items
    drop constraint proposal_items_taxes_obj_chk,
    drop constraint proposal_items_tax_percent_chk,
    drop constraint proposal_items_confidence_chk,
    drop column taxes,
    drop column tax_percent,
    drop column confidence,
    drop column specification,
    drop column category,
    drop column unit,
    drop column manufacturer,
    drop column part_number`.execute(db);
}
