import { sql, type Transaction } from "kysely";
import type { Database } from "db";

/**
 * CRM-L5 (item 4, sobra do CRM-L4) — o quadro de sócios da BrasilAPI vira PESSOA candidata
 * (`people` + `company_people` com `link_type = socio`, `enrichment_source = brasilapi`).
 * Quando o CNPJ da empresa é apagado ou trocado, esse nome de pessoa real deixa de descrever a
 * empresa. Sai o vínculo e a pessoa, SOMENTE se ela nunca foi usada.
 *
 * "Usada" é qualquer sinal de que alguém trabalhou com ela: confirmada como stakeholder de
 * oportunidade (ou apontada como "reporta a"), atividade, tarefa, comunicação (e-mail/WhatsApp),
 * vínculo com OUTRA empresa, chave de grupo econômico, ou dado que só um humano põe (e-mail,
 * telefone, nota, influência, papel de decisão, relacionamento, dono, última interação). Nada é
 * apagado de quem tem algum desses sinais: a pessoa e o vínculo ficam como estavam.
 *
 * O DELETE passa pelos mesmos gatilhos de auditoria (0154) de qualquer DELETE; esta função não
 * toca em gatilho nem em trilha.
 */
export async function removerSociosCandidatosNaoUsados(
  trx: Transaction<Database>,
  companyId: string,
): Promise<number> {
  const candidatas = await trx
    .selectFrom("company_people as cp")
    .innerJoin("people as p", "p.id", "cp.person_id")
    .select("p.id as id")
    .where("cp.company_id", "=", companyId)
    .where("cp.link_type", "=", "socio")
    .where("p.enrichment_source", "=", "brasilapi")
    .where(
      sql<boolean>`coalesce(array_length(p.emails, 1), 0) = 0
        and coalesce(array_length(p.phones, 1), 0) = 0
        and p.notes is null and p.influence is null and p.decision_role is null
        and p.relationship_strength is null and p.stance is null and p.owner_user_id is null
        and p.reports_to_person_id is null and p.last_interaction_at is null
        and not exists (select 1 from opportunity_stakeholders s
                         where s.person_id = p.id or s.reports_to_person_id = p.id)
        and not exists (select 1 from activities a where a.person_id = p.id)
        and not exists (select 1 from tasks t where t.person_id = p.id)
        and not exists (select 1 from communications c where c.person_id = p.id)
        and not exists (select 1 from economic_group_key_people g where g.person_id = p.id)
        and not exists (select 1 from people r where r.reports_to_person_id = p.id)
        and not exists (select 1 from company_people o
                         where o.person_id = p.id and o.company_id <> ${companyId})`,
    )
    .execute();
  if (candidatas.length === 0) return 0;
  const ids = candidatas.map((c) => c.id);
  await trx
    .deleteFrom("company_people")
    .where("company_id", "=", companyId)
    .where("person_id", "in", ids)
    .execute();
  await trx.deleteFrom("people").where("id", "in", ids).execute();
  return ids.length;
}
