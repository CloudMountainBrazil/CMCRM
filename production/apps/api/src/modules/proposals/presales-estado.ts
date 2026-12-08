import { sql } from "kysely";

/**
 * CRM-FINAL2/FINAL4: o estado que o Pre-Sales vive para UMA proposta entregue, calculado num só
 * lugar. Enquanto o registro entregue está em estado de elaboração (draft/in_approval/revised/
 * rejected), os EVENTOS dizem mais que o último envelope: `proposal_ready` da mesma versão =
 * aprovada; `proposal_submitted` = em aprovação.
 *
 * O fragmento lê o alias `ppp` (`presales_proposal_provenance`): quem o usa define o alias na sua
 * subconsulta. A lista de propostas e o resumo da oportunidade (gaveta, cartões) usam ESTE
 * fragmento — o texto gravado em `latest_proposal_summary` só conhece o envelope e não pode ser
 * a fonte do estado.
 */
export const ESTADO_DO_PRESALES_SQL = sql<string | null>`case
      when ppp.presales_status in ('draft','in_approval','revised','rejected') and exists (
        select 1 from presales_demand_events e where e.demand_id = ppp.demand_id
          and e.event = 'proposal_ready' and (e.details->>'proposal_version') = ppp.presales_version::text
      ) then 'approved'
      when ppp.presales_status in ('draft','revised','rejected') and exists (
        select 1 from presales_demand_events e where e.demand_id = ppp.demand_id
          and e.event = 'proposal_submitted' and (e.details->>'proposal_version') = ppp.presales_version::text
      ) then 'in_approval'
      else ppp.presales_status end`;

/** Estado da proposta do Pre-Sales mais recente e vigente de uma oportunidade (`opportunities.id`). */
export const ESTADO_DA_ULTIMA_PROPOSTA_DO_PRESALES_SQL = sql<
  string | null
>`(select ${ESTADO_DO_PRESALES_SQL}
    from presales_proposal_provenance ppp
    join proposals p on p.id = ppp.proposal_id
    where p.opportunity_id = opportunities.id and p.archived_at is null and p.presales_discarded_at is null
    order by p.created_at desc, p.version desc limit 1)`;
