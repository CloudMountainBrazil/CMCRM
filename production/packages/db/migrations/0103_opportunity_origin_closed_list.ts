import { Kysely, sql } from "kysely";

/**
 * CMCRM-014 (QA E2E 08/11/2026) — D-LEGADO (dono, 08/11/2026): "origem vira LISTA FECHADA na
 * escrita + MIGRAÇÃO que consolida as variantes existentes".
 *
 * `opportunities.origin` sempre aceitou texto livre (`CreateOpportunityDto.origin` era
 * `@IsString()` puro), enquanto `leads.origin` já era lista fechada em código (`LEAD_ORIGINS`,
 * `create-lead.dto.ts`) desde antes desta fase. Resultado medido no ambiente de QA: a mesma
 * origem virava duas chaves na pizza de origem do Meu Dia e na distribuição de Relatórios
 * porque "Indicacao" e "Indicação" (ou qualquer outra variante de grafia) são strings
 * diferentes para um `GROUP BY origin`.
 *
 * (1) CONSOLIDA as variantes existentes: normaliza por `lower(trim(...))` e casa contra os
 * slugs de `OPPORTUNITY_ORIGINS` (`opportunity-origins.ts`) e seus acentos mais comuns. Uma
 * origem que não bate com NENHUM slug conhecido (medido no dev: uma única linha, um título de
 * projeto de fixture de E2E gravado por engano no campo errado, não uma variante de grafia de
 * origem real) cai em `'manual'` — mesmo fallback genérico que `today-overview.service.ts` já
 * usa para origem ausente, nunca invenção de uma categoria nova sem o dono.
 *
 * (2) FECHA a lista com um `CHECK`, no mesmo idioma de `opportunities_deal_type_ck`
 * (migration 0052) — a diferença é que aqui `origin` continua podendo ser `NULL` (nunca foi
 * obrigatório, e esta unidade não decidiu torná-lo).
 *
 * ACHADO NOVO (QA F2, 08/11/2026, U-INT-06-cmcrm/f2-cmcrm2-f) corrigido NESTA versão da 0103,
 * antes de ela ter sido aplicada em qualquer banco fora do teste efêmero da própria fase:
 * `validarCriacaoDeOportunidade` (`presales-inbound/inbound-contract.ts`) grava
 * `origin = "presales"` por padrão quando a integração do PreSales não manda o campo — o caso
 * comum — e essa é a única origem que `criarOportunidade` escreve direto por Kysely, fora do
 * `CreateOpportunityDto`. Sem `"presales"` na lista fechada, toda chamada real sem `origin`
 * explícito quebraria o insert com violação deste `CHECK`. Acrescentado aqui, não numa migração
 * nova, porque a lista ainda não tinha sido publicada em banco nenhum.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    update opportunities
    set origin = case lower(trim(origin))
      when 'whatsapp' then 'whatsapp'
      when 'formulario' then 'formulario'
      when 'formulário' then 'formulario'
      when 'email' then 'email'
      when 'e-mail' then 'email'
      when 'evento' then 'evento'
      when 'indicacao' then 'indicacao'
      when 'indicação' then 'indicacao'
      when 'importacao' then 'importacao'
      when 'importação' then 'importacao'
      when 'api' then 'api'
      when 'integracao' then 'integracao'
      when 'integração' then 'integracao'
      when 'manual' then 'manual'
      when 'lead-convertido' then 'lead-convertido'
      when 'lead convertido' then 'lead-convertido'
      when 'presales' then 'presales'
      else 'manual'
    end
    where origin is not null
  `.execute(db);

  await sql`
    alter table opportunities add constraint opportunities_origin_ck
    check (origin is null or origin in (
      'whatsapp', 'formulario', 'email', 'evento', 'indicacao', 'importacao', 'api',
      'integracao', 'manual', 'lead-convertido', 'presales'
    ))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table opportunities drop constraint opportunities_origin_ck`.execute(db);
}
